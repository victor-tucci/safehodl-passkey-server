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
          package_name: "com.vigneshbdx.safehodl_v2",
          sha256_cert_fingerprints: [
            "2A:C4:5F:1F:63:68:F2:54:82:3A:9A:6C:E0:EF:08:EC:76:4C:E0:19:EA:DB:B2:A5:42:AC:89:F5:E9:96:64:56",
          ],
        },
      },
    ]);
});

export default router;