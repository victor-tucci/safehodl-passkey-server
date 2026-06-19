import express from 'express';

const router = express.Router();

// Mobile passkey server
router.get("/apple-app-site-association", (req, res) => {
    res.set({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    const appIdentifier = "FZZKKA62H4.com.adi52.abstractionkitrnpasskeysexample";

    res.json({
      webcredentials: {
        apps: [appIdentifier],
      },
      applinks: {
        details: [
          {
            appIDs: [appIdentifier],
            components: [
              {
                "/": "/*",
                comment: "Matches any URL",
              },
            ],
          },
        ],
      },
    });
});

router.get("/assetlinks.json", (req, res) => {
    res.set({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });

    res.json([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.victor_001.safeHodlmobileappv1",
          sha256_cert_fingerprints: [
            "FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C",
          ],
        },
      },
    ]);
});

export default router;