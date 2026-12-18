// Notarization script for macOS (placeholder for cross-platform compatibility)
// This is a no-op on Windows and Linux
module.exports = async function notarize(context) {
    if (process.platform !== 'darwin') {
        return;
    }
    const { notarize } = require('electron-notarize');
    await notarize({
        appBundleId: 'place.run.odigo.desktop',
        appPath: context.appOutDir + '/Odigo Desktop.app',
        appleId: process.env.APPLE_ID,
        appleIdPassword: process.env.APPLE_ID_PASSWORD,
        teamId: process.env.APPLE_TEAM_ID,
    });
};