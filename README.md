# Bingo Night

A Traditional Chinese number caller for in-person Bingo with physical cards. A host starts a room and uses two controls to spin and reveal each ball. Guests enter the same room number and see the current result and draw history.

## Run a local test

Use Node.js 24.12 or later for the Firebase SDK's development tooling. Start the Firebase Authentication and Realtime Database emulators using the Firebase CLI.

```sh
npm ci
npm test
firebase emulators:start --project demo-bingo-night --only auth,database
npm run build -- --emulator
python3 -m http.server 8766 --bind 127.0.0.1 --directory ../bingo-preview
```

Open the preview in a host tab and a guest tab. Enter the host's eight-digit room code in the guest tab. Run `npm run test:connections` while the emulators are running to verify database access and draw transitions.

## Publish

Enable anonymous Firebase Authentication and create a Realtime Database in locked mode. Add the GitHub Pages domain under Authentication's authorized domains. Set `firebase.web.json` to the registered web configuration, including the Realtime Database URL. Firebase's web configuration belongs in the browser. Admin keys and service account credentials belong outside the repository.

Deploy the rules and the anonymous sign-in provider with `firebase deploy --project YOUR_PROJECT --only database,auth`, build with `npm run build`, and publish the repository's `docs` folder via GitHub Pages with HTTPS enforcement.

Run `npm run test:connections -- --live` to verify the deployed setup. This creates a test room and two anonymous test identities in the Firebase project named by the web configuration.

## Room access

The eight-digit room code grants read access to one room's draw state for up to 24 hours. Firebase ties the host to the browser's anonymous Auth identity. Database rules keep room listings and host identifiers private, limit writes to the room owner, and validate each spin, reveal, and reset. Guest access requires the room code. Hosts can resume the latest room from the browser that created it.
