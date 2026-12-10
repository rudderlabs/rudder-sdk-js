# React hooks sample app (Vite)

This sample loads the RudderStack JavaScript SDK (`@rudderstack/analytics-js`) in a React app with a reusable `useRudderAnalytics` hook. It uses [Vite](https://vite.dev/) for the dev server and build, and [Vitest](https://vitest.dev/) for tests.

## Configure

1. In the repository root, create `.env` from `.env.example` if it does not exist yet. Do not overwrite an existing `.env`:

   ```bash
   [ -f .env ] || cp .env.example .env
   ```

2. In the root `.env`, set `WRITE_KEY` and `DATAPLANE_URL`. Set `CONFIG_SERVER_HOST` only when you use a custom control plane.
3. Run the shared setup script from the repository root:

   ```bash
   ./scripts/setup-examples-env.sh
   ```

The script creates this sample's `.env` file with the `VITE_RUDDERSTACK_*` values. You can also copy this directory's `.env.example` to `.env` and replace each placeholder manually.

## Scripts

- `npm start` (or `npm run dev`): runs the dev server on [http://localhost:3000](http://localhost:3000). Set `PORT` in the shell or in this app's `.env` to use another port.
- `npm test`: runs the tests once.
- `npm run build`: builds the app into the `build` folder. To serve the app from a subdirectory (previously `PUBLIC_URL` with Create React App), pass the base path, for example `npm run build -- --base=/demo/`.
- `npm run preview`: serves the production build locally.
