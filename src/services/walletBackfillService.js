import { getUsersWithoutWallet, setWalletAddressIfEmpty } from '../models/usersModel.js';
import { generateEthAddress, checkFactoryDeployment, factoryInfo } from '../utils/ethAddressGenerator.js';
import { isValidAddress } from '../utils/validators.js';
import { logger } from '../utils/logger.js';

const BATCH_SIZE = 200;
const DUPLICATE_ENTRY = 'ER_DUP_ENTRY';
// The same failure for every user means a setup problem (wrong contract
// address, RPC down), not a problem with those users — stop instead of
// spending one RPC call and one error line per row.
const MAX_CONSECUTIVE_FAILURES = 5;

// Verifies the factory contract exists on the chain addresses are derived
// on. Returns false (after logging why) when deriving cannot work.
async function factoryIsUsable() {
    const { factory, derivationChain } = factoryInfo;
    const deployedOn = await checkFactoryDeployment();
    const status = deployedOn[derivationChain];

    if (status === true) return true;

    if (status === null) {
        logger.error(`[WALLET-BACKFILL] Could not reach the ${derivationChain} RPC — check API_KEY / network. Skipping`);
        return false;
    }

    const elsewhere = Object.entries(deployedOn).filter(([, ok]) => ok === true).map(([name]) => name);
    logger.error(
        `[WALLET-BACKFILL] No contract at factory ${factory} on "${derivationChain}" — wallet addresses cannot be derived. ` +
        (elsewhere.length > 0
            ? `It IS deployed on: ${elsewhere.join(', ')}. generateEthAddress() must use that chain's RPC.`
            : 'It is not deployed on any configured chain either. Check SAFEHODL_FACTORY in src/utils/ethAddressGenerator.js and the RPC URLs in src/utils/chainList.js.') +
        ' Skipping'
    );
    return false;
}

/**
 * Fills users.walletAddress for every row where it is empty.
 *
 * The address is the counterfactual SafeHodl account the factory derives from
 * the user's passkey public key (generateEthAddress -> factory.getAddress), so
 * it can be recomputed from pubkeyX / pubkeyY alone — one RPC call per user.
 *
 * Runs at startup, before the Alchemy reconciliation, so freshly filled
 * addresses (alchemySynced = 0) are pushed to the webhooks in the same boot.
 * Safe to run repeatedly: rows that already have an address are never touched,
 * and a user that fails is logged, skipped and retried on the next start.
 *
 * @returns {{ total: number, updated: number, skipped: number, failed: number }}
 */
export async function backfillWalletAddresses({ batchSize = BATCH_SIZE } = {}) {
    const summary = { total: 0, updated: 0, skipped: 0, failed: 0 };

    if (!process.env.API_KEY) {
        logger.warn('[WALLET-BACKFILL] API_KEY (Infura) is not set — cannot derive wallet addresses, skipping');
        return summary;
    }

    if (!(await factoryIsUsable())) return summary;

    let consecutiveFailures = 0;

    // Users that failed or were skipped stay empty; remember them so the next
    // page does not fetch the same rows forever.
    let afterId = 0;

    for (;;) {
        const users = await getUsersWithoutWallet(afterId, batchSize);
        if (users.length === 0) break;

        for (const user of users) {
            afterId = user.id;
            summary.total++;

            // A P-256 coordinate is exactly 32 bytes; anything else is not a
            // real passkey key and the factory call would return garbage.
            if (!Buffer.isBuffer(user.pubkeyX) || !Buffer.isBuffer(user.pubkeyY) ||
                user.pubkeyX.length !== 32 || user.pubkeyY.length !== 32) {
                logger.warn(`[WALLET-BACKFILL] user ${user.id}: stored public key is not 32+32 bytes — skipped`);
                summary.skipped++;
                continue;
            }

            try {
                const address = await generateEthAddress(
                    '0x' + user.pubkeyX.toString('hex'),
                    '0x' + user.pubkeyY.toString('hex')
                );

                if (!isValidAddress(address)) {
                    throw new Error(`factory returned an invalid address: ${String(address).slice(0, 60)}`);
                }

                const changed = await setWalletAddressIfEmpty(user.id, address);
                if (changed) {
                    summary.updated++;
                    logger.info(`[WALLET-BACKFILL] user ${user.id}: walletAddress = ${address}`);
                } else {
                    summary.skipped++; // filled by a registration in the meantime
                }
                consecutiveFailures = 0;
            } catch (error) {
                summary.failed++;
                const reason = error?.code === DUPLICATE_ENTRY
                    ? 'address already belongs to another user'
                    : error.message;
                logger.error(`[WALLET-BACKFILL] user ${user.id}: ${reason}`);

                if (error?.code !== DUPLICATE_ENTRY && ++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                    logger.error(
                        `[WALLET-BACKFILL] ${MAX_CONSECUTIVE_FAILURES} users failed in a row — stopping. ` +
                        `Verifier ${factoryInfo.verifier} / factory ${factoryInfo.factory} on "${factoryInfo.derivationChain}" ` +
                        'are probably wrong for this chain. Remaining users are retried on the next start.'
                    );
                    return summary;
                }
            }
        }

        if (users.length < batchSize) break;
    }

    if (summary.total === 0) {
        logger.info('[WALLET-BACKFILL] Every user already has a walletAddress — nothing to do');
    } else {
        logger.info(
            `[WALLET-BACKFILL] Done — ${summary.updated} filled, ${summary.skipped} skipped, ` +
            `${summary.failed} failed (of ${summary.total} without an address)`
        );
    }
    return summary;
}
