# React hooks sample app (Vite)

This sample loads the RudderStack JavaScript SDK (`@rudderstack/analytics-js`) in a React app with a reusable `useRudderAnalytics` hook. It uses [Vite](https://vite.dev/) for the dev server and build, and [Vitest](https://vitest.dev/) for tests.

## Configure

From the repository root, create `.env` from `.env.example`, and then run the shared setup script:

```bash
cp .env.example .env
./scripts/setup-examples-env.sh
```

The script creates this sample's `.env` file with the `VITE_RUDDERSTACK_*` values. You can also copy this directory's `.env.example` to `.env` and replace each placeholder manually.

## Scripts

- `npm start` (or `npm run dev`): runs the dev server on [http://localhost:3000](http://localhost:3000). Set `PORT` to use another port.
- `npm test`: runs the tests once.
- `npm run build`: builds the app into the `build` folder.
- `npm run preview`: serves the production build locally.
