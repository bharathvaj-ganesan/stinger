import { appObject, appWorker } from "../workers/host.mjs";
import app from "./build/app.wasm";

const options = { maxBody: 3_000_000, maxResponse: 4_000_000, busyMs: 300 };
export const App = appObject(app, options);
export default appWorker(options);
