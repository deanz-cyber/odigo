# Odigo Versioning, Release Management & Automatic Update System

## Overview

This document describes the complete versioning, release management, and automatic update infrastructure for the Odigo project. The system supports independent versioning for Desktop, Android, Web, Server, and API components with semantic versioning (MAJOR.MINOR.PATCH).

## Architecture

### Components

1. **Version Management** (`project/version.mjs`, `project/versions.json`)
   - Single authoritative version source per component
   - Semantic versioning with build metadata
   - Channel support (stable, beta, dev)

2. **Desktop Automatic Updater** (`project/desktop.mjs`, `project/preload.mjs`)
   - Electron-updater with electron-builder and NSIS
   - Automatic checks on startup and 4-hour intervals
   - Manual check via Settings → Check for Updates
   - Background downloads with progress
   - Install Now, Install on Exit, Remind Me Later options
   - Signature and SHA-512 verification

3. **Server Release Management** (`project/operations/releases.mjs`, `project/operations/admin.mjs`)
   - Admin panel with full CRUD for releases
   - Package management with SHA-512 and signatures
   - Gradual rollout with percentage-based assignment
   - Update signing key management
   - Audit logging

4. **Public Update API** (`project/server.mjs`)
   - `GET /api/update-check` - Check for updates
   - `GET /api/version` - Get all component versions
   - `GET /api/backend-status` - Health check

5. **Security** (`project/update-security.mjs`, `project/manifest.mjs`)
   - RSA-SHA256 signature verification
   - SHA-512 integrity checks
   - Downgrade protection
   - HTTPS enforcement
   - Certificate pinning support

## Quick Start

### Prerequisites

- Node.js >= 22.13.0
- Windows (for desktop builds)
- Code signing certificates (for production)

### Development Setup

```bash
cd project
npm ci
```

### Building Desktop App

```bash
# Development build (unpacked)
npm run build:dir

# Production build with installer
npm run dist
```

### Generating Signing Keys

```bash
# Generate RSA key pair for update signing
node manifest.mjs generate-keys

# Keys stored in project/build/keys/
# - odigo-<timestamp>.pub (public key - distribute with app)
# - odigo-<timestamp>.key (private key - KEEP SECURE)
```

### Creating a Release

```bash
# Full release process (version bump, build, publish)
node release.mjs full 2.1.0 stable

# Or step by step:
node release.mjs version 2.1.0      # Update version
node release.mjs build              # Build installer
node release.mjs publish stable     # Publish to stable channel
```

### Publishing to Server

1. Copy release artifacts to server `release/` directory
2. Run checksum generator:
   ```bash
   node checksum.mjs
   ```
3. Sign manifest:
   ```bash
   node manifest.mjs sign 2.1.0 stable
   ```
4. In Admin Panel → Releases:
   - Create release with version, channel, platform
   - Add package with filename, URL, size, SHA-512
   - Click "Publish"

## Version Management

### Version File Structure

`project/versions.json`:
```json
{
  "desktop": {
    "version": "2.0.0",
    "channel": "stable",
    "build": 1,
    "buildDate": "2026-12-18T00:00:00.000Z",
    "minimumClientVersion": "1.0.0"
  },
  "android": { ... },
  "web": { ... },
  "server": { ... },
  "api": { ... }
}
```

### Accessing Versions

```javascript
// In Node.js/Electron main process
import { getVersion, getFullVersionString, getChannel } from './version.mjs';

console.log(getVersion('desktop'));        // "2.0.0"
console.log(getFullVersionString());       // "2.0.0+build.1.stable"
console.log(getChannel('android'));        // "stable"

// In renderer/web process
const versions = await window.odigoVersion.getVersion();
const update = await window.odigoVersion.checkUpdate('stable', 'desktop', 'x64', '2.0.0');
```

### Build Integration

The `package-desktop.mjs` build script automatically reads version from `package.json` and embeds it in the built app.

## Desktop Automatic Updater

### Configuration

In `desktop.mjs`:
```javascript
const UPDATE_URL = 'https://odigo.run.place/updates/desktop/';
autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_URL });
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.allowPrerelease = getChannel() !== 'stable';
```

### Update Flow

1. **Check**: On startup + every 4 hours + manual
2. **Download**: Background with progress events
3. **Verify**: SHA-512 + RSA signature
4. **Prompt**: Install Now / Install on Exit / Remind Me Later
5. **Install**: `quitAndInstall()` on user confirmation

### Update Dialog States

- `checking` - Checking for updates
- `available` - Update found, show release notes
- `downloading` - Progress bar
- `downloaded` - Ready to install
- `error` - Error message
- `not-available` - Already on latest version

### Security Features

- **Downgrade Protection**: Rejects versions <= current
- **SHA-512 Verification**: Validates installer integrity
- **RSA Signature Verification**: Validates manifest authenticity
- **HTTPS Only**: Rejects HTTP update URLs
- **Host Allowlist**: Only `odigo.run.place` and subdomains

## Server Release Management

### Database Schema

```sql
-- Releases
CREATE TABLE odigo_releases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('stable','beta','dev')),
    platform TEXT NOT NULL CHECK (platform IN ('desktop','android','web','server','api')),
    architecture TEXT NOT NULL CHECK (architecture IN ('x64','arm64','universal','all')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','withdrawn','deprecated')),
    release_notes TEXT NOT NULL DEFAULT '',
    minimum_client_version TEXT NOT NULL DEFAULT '1.0.0',
    mandatory INTEGER NOT NULL DEFAULT 0,
    rollout_percentage INTEGER NOT NULL DEFAULT 100,
    created_at INTEGER NOT NULL,
    published_at INTEGER,
    created_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    UNIQUE (version, channel, platform, architecture)
);

-- Packages
CREATE TABLE odigo_release_packages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    release_id INTEGER NOT NULL REFERENCES odigo_releases(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    url TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha512 TEXT NOT NULL,
    signature TEXT,
    signature_algorithm TEXT DEFAULT 'RSA-SHA256',
    architecture TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (release_id, filename)
);

-- Rollout tracking
CREATE TABLE odigo_release_rollout (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    release_id INTEGER NOT NULL REFERENCES odigo_releases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    assigned_at INTEGER NOT NULL,
    installed_at INTEGER,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','installed','failed','skipped')),
    UNIQUE (release_id, account_id)
);

-- Signing keys
CREATE TABLE odigo_update_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    algorithm TEXT NOT NULL DEFAULT 'RSA-SHA256',
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
);
```

### Admin API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/admin/releases` | List releases (with filters) |
| GET | `/api/admin/releases?id=<id>` | Get release details |
| POST | `/api/admin/releases` | Create draft release |
| PATCH | `/api/admin/releases?id=<id>` | Update draft release |
| POST | `/api/admin/releases/publish?id=<id>` | Publish release |
| POST | `/api/admin/releases/withdraw?id=<id>` | Withdraw published release |
| POST | `/api/admin/releases/deprecate?id=<id>` | Deprecate release |
| DELETE | `/api/admin/releases?id=<id>` | Delete draft release |
| POST | `/api/admin/releases/packages?release_id=<id>` | Add package to release |
| DELETE | `/api/admin/releases/packages?id=<id>` | Remove package |
| GET | `/api/admin/releases/rollout?release_id=<id>` | Rollout statistics |
| GET | `/api/admin/update-keys` | List signing keys |
| POST | `/api/admin/update-keys` | Add signing key |
| POST | `/api/admin/update-keys/revoke?key_id=<id>` | Revoke signing key |

### Release Lifecycle

```
DRAFT → PUBLISHED → WITHDRAWN → DEPRECATED
  ↓         ↓
DELETE    (can't delete)
```

### Gradual Rollout

- Set `rollout_percentage` (0-100) when publishing
- Users assigned deterministically via hash(account_id + release_id)
- Track installation status in `odigo_release_rollout`
- View statistics in admin panel

### Mandatory Updates

- Set `mandatory = 1` for security updates
- Client must install before continuing
- Minimum client version enforced

## Public Update API

### Check for Updates

```
GET /api/update-check?channel=stable&platform=desktop&architecture=x64&version=2.0.0&account_id=<id>
```

Response:
```json
{
  "updateAvailable": true,
  "version": "2.1.0",
  "releaseNotes": "Bug fixes and improvements",
  "releaseDate": 1702900000000,
  "mandatory": false,
  "minimumClientVersion": "1.0.0",
  "packages": [
    {
      "id": 1,
      "filename": "odigo-2.1.0.exe",
      "url": "https://odigo.run.place/updates/desktop/odigo-2.1.0.exe",
      "size": 12345678,
      "sha512": "...",
      "signature": "...",
      "signature_algorithm": "RSA-SHA256",
      "architecture": "x64"
    }
  ]
}
```

### Get Versions

```
GET /api/version
```

Response:
```json
{
  "desktop": { "version": "2.0.0", "channel": "stable", "build": 1, ... },
  "android": { "version": "2.0.0", "channel": "stable", "build": 1, ... },
  "web": { "version": "2.0.0", "channel": "stable", "build": 1, ... },
  "server": { "version": "2.0.0", "channel": "stable", "build": 1, ... },
  "api": { "version": "2.0.0", "channel": "stable", "build": 1, ... }
}
```

## Security

### Threat Model

| Threat | Mitigation |
|--------|------------|
| Downgrade attack | Version comparison, reject <= current |
| Replay attack | Timestamped manifests, key rotation |
| Supply chain | RSA signatures, SHA-512, key management |
| Path traversal | Filename validation, safe path joining |
| MITM | HTTPS only, certificate pinning |
| Key compromise | Key revocation, rotation |

### Key Management

1. **Generate Keys**:
   ```bash
   node manifest.mjs generate-keys
   ```

2. **Store Private Key**: Secure, offline, access-controlled
   - Never commit to repository
   - Use HSM or secure key management in production

3. **Distribute Public Key**: Embed in app (`build/keys/update-public.pem`)

4. **Rotate Keys**: Add new key, revoke old after transition period

### Signing Process

```bash
# 1. Build release
node release.mjs build

# 2. Generate checksums
node checksum.mjs

# 3. Sign manifest
node manifest.mjs sign 2.1.0 stable
```

The manifest (`latest.yml`) includes:
- Version, channel, release date
- File list with URLs, SHA-512, sizes
- RSA-SHA256 signature of manifest content

### Verification Process (Client)

1. Download `latest.yml` from update server
2. Verify RSA signature using embedded public key
3. Parse manifest, find matching package for architecture
4. Download installer
5. Verify SHA-512 matches manifest
6. Verify signature if present
7. Check downgrade protection
8. Prompt user for installation

## Platform Integration

### Desktop (Electron)

- Native auto-updater via `electron-updater`
- NSIS installer with per-user installation
- Preserves user data, settings, sessions
- Menu: Help → Check for Updates
- Version in window title and About dialog

### Android (Capacitor)

- Uses Google Play for primary distribution
- WebView loads from `/mobile/` endpoint
- Version check via `/api/version` on app start
- In-app update prompt for critical updates
- Capacitor config in `mobile/capacitor.config.ts`

### Web

- Cache invalidation via service worker
- Version check on page load
- Prompt for refresh when new deployment detected
- `GET /api/version` for version display

### Server

- Versioned deployments via git tags
- Database migrations in `radar-storage.mjs` (schema_version)
- Backup before migration
- Rollback procedure documented

### API

- Backward compatibility maintained
- Minimum client version enforced via `minimum_client_version`
- Deprecation headers for old endpoints
- Version in response headers

## Admin Panel Usage

### Accessing

1. Navigate to `https://your-domain/admin/`
2. Sign in with admin account
3. Click "Releases" in navigation

### Creating a Release

1. Click "Create Release"
2. Fill in:
   - Version (MAJOR.MINOR.PATCH)
   - Channel (stable/beta/dev)
   - Platform (desktop/android/web/server/api)
   - Architecture (x64/arm64/universal/all)
   - Release Notes (Markdown)
   - Minimum Client Version
   - Rollout Percentage (0-100)
   - Mandatory Update checkbox
3. Click "Create"

### Adding Packages

1. Click "Details" on a draft release
2. Click "Add Package"
3. Fill in:
   - Filename (e.g., `odigo-2.1.0.exe`)
   - Download URL
   - File size in bytes
   - SHA-512 checksum
   - Signature (base64, optional)
   - Architecture
4. Click "Add"

### Publishing

1. Ensure at least one package added
2. Click "Publish" on draft release
3. Release becomes available to clients
4. Rollout begins based on percentage

### Monitoring

- View rollout statistics: installed/pending/failed counts
- Audit log tracks all admin actions
- Export data for analysis

## Testing

### Running Tests

```bash
cd project
node run-tests.mjs
```

### Test Coverage

- Version parsing and comparison
- Release CRUD operations
- Package validation (SHA-512 format)
- Signature verification
- Downgrade protection
- HTTPS enforcement
- Rollout assignment logic
- Key management

### Manual Testing Checklist

- [ ] Fresh install → version displayed correctly
- [ ] Update check on startup
- [ ] Manual update check (Settings → Check for Updates)
- [ ] Update available → download → install
- [ ] Update not available → correct message
- [ ] Interrupted download → resume
- [ ] Invalid signature → rejected
- [ ] Corrupted package → rejected
- [ ] Offline → graceful handling
- [ ] Failed install → recovery
- [ ] Channel isolation (stable/beta/dev)
- [ ] User data preserved after update
- [ ] Unauthorized publish attempt → blocked
- [ ] Rollout percentage respected
- [ ] Mandatory update enforced

## Deployment

### Production Checklist

- [ ] Generate and secure signing keys
- [ ] Configure code signing certificates (Windows)
- [ ] Set up HTTPS update server
- [ ] Configure CDN for update distribution
- [ ] Set up monitoring/alerting
- [ ] Document rollback procedures
- [ ] Test disaster recovery

### Update Server Structure

```
https://odigo.run.place/updates/desktop/
├── latest.yml              # Signed manifest
├── SHA512SUMS              # Checksums
├── SHA512SUMS.json         # JSON checksums
├── Odigo-2.0.0.exe         # Installer
├── Odigo-2.0.1.exe
└── ...
```

### Environment Variables

```bash
# Server
ODIGO_FOLDER=C:\tmp\Odigo
RADAR_PORT=18765
RADAR_PUBLIC_ORIGIN=https://odigo.run.place
RADAR_TLS_CERT=/path/to/cert.pem
RADAR_TLS_KEY=/path/to/key.pem

# Desktop Build
ODIGO_SERVER_ORIGIN=https://odigo.run.place
ODIGO_UPDATE_URL=https://odigo.run.place/updates/desktop/

# Android Build
ODIGO_ANDROID_EMBEDDED=1
ODIGO_SERVER_ORIGIN=https://odigo.run.place
ODIGO_MOBILE_URL=https://odigo.run.place/mobile/
```

### Rollback Procedure

1. **Withdraw Release** in Admin Panel
2. **Remove** update files from server
3. **Revert** database migration if needed
4. **Deploy** previous version
5. **Monitor** client update checks

## Troubleshooting

### Common Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| Update check fails | Network/SSL | Verify HTTPS, certificates, DNS |
| Signature invalid | Key mismatch | Regenerate keys, update public key in app |
| SHA-512 mismatch | Corrupted download | Re-upload package, regenerate checksums |
| Downgrade blocked | Version comparison | Ensure version bump is correct |
| Rollout not working | Percentage config | Check rollout_percentage, user assignment |
| Admin panel 403 | Role missing | Grant admin role via bootstrap |

### Debug Logging

Enable debug logging in desktop:
```javascript
autoUpdater.logger = require('electron-log');
autoUpdater.logger.transports.file.level = 'debug';
```

Server logs:
```bash
# Check server logs for update-check requests
grep "update-check" server.log
```

## File Reference

### Core Files

| File | Purpose |
|------|---------|
| `project/version.mjs` | Version utilities |
| `project/versions.json` | Authoritative versions |
| `project/desktop.mjs` | Electron main + updater |
| `project/preload.mjs` | Renderer API bridge |
| `project/update-security.mjs` | Security verification |
| `project/manifest.mjs` | Manifest generation/signing |
| `project/checksum.mjs` | SHA-512 generation |
| `project/release.mjs` | Release automation |
| `project/package.json` | Electron-builder config |

### Server Files

| File | Purpose |
|------|---------|
| `project/server.mjs` | HTTP server + update API |
| `project/radar-storage.mjs` | Database + release logic |
| `project/operations/admin.mjs` | Admin API |
| `project/operations/releases.mjs` | Release management |
| `project/operations/panel.js` | Admin UI |

### Mobile Files

| File | Purpose |
|------|---------|
| `project/mobile/src/main.tsx` | React app + version display |
| `project/mobile/src/style.css` | Version info styling |
| `project/mobile/capacitor.config.ts` | Android config |

### Build Resources

| File | Purpose |
|------|---------|
| `project/build/license.txt` | EULA |
| `project/build/icon.ico` | App icon |
| `project/build/notarize.js` | macOS notarization |
| `project/build/keys/` | Signing keys (gitignored) |

## Maintenance

### Regular Tasks

- **Weekly**: Check for security updates to dependencies
- **Monthly**: Rotate update signing keys
- **Per Release**: Update versions, generate keys, sign manifests
- **Quarterly**: Review rollout statistics, audit logs

### Dependency Updates

```bash
cd project
npm outdated
npm update
# Test thoroughly before deploying
```

## Support

For issues with the update system:
1. Check admin panel audit logs
2. Review server logs for `/api/update-check`
3. Verify manifest signature and checksums
4. Test with manual update check in desktop app
5. Contact: security@odigo.run.place

---

*Last updated: 2026-12-18*
*Version: 2.0.0*