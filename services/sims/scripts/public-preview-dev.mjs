/** Dev workflow wrapper: public process receives an explicit allowlist too. */
import { spawn } from "node:child_process";
const allowed = ["PATH","HOME","LANG","NODE_ENV","PORT","BASE_PATH","REPL_ID",
  "PUBLIC_DATABASE_URL","PUBLIC_READER_PASSWORD","PUBLIC_DB_HOST","PUBLIC_DB_PORT","PUBLIC_DB_NAME","PUBLIC_DB_SSL",
  "DEFAULT_OBJECT_STORAGE_BUCKET_ID"];
const env = Object.fromEntries(allowed.filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
// Derive only non-secret connection metadata in the private parent if needed.
if (!env.PUBLIC_DATABASE_URL && env.PUBLIC_READER_PASSWORD && !env.PUBLIC_DB_HOST) {
  const child = spawn("python",["-c",
    "import json; from src.public_site_server import public_environment; e=public_environment(); print(json.dumps({k:e[k] for k in ('PUBLIC_DB_HOST','PUBLIC_DB_PORT','PUBLIC_DB_NAME','PUBLIC_DB_SSL') if k in e}))"],
    {cwd:process.cwd(),stdio:["ignore","pipe","ignore"]});
  let text="";
  child.stdout.on("data",chunk=>text+=chunk);
  await new Promise(resolve=>{
    const timer=setTimeout(()=>{child.kill("SIGKILL");resolve();},5000);
    child.on("error",()=>{clearTimeout(timer);resolve();});
    child.on("exit",()=>{clearTimeout(timer);resolve();});
  });
  try { Object.assign(env,JSON.parse(text)); } catch { /* child fails closed */ }
}
const production = process.env.NODE_ENV === "production";
let service, stopping = false, quick = 0;
function start() {
  const started = Date.now();
  service = spawn(production ? "node" : "pnpm",
    production ? ["--enable-source-maps","artifacts/api-server/dist/index.mjs"] :
      ["--filter","@workspace/sims-public-api","run","dev"], {env,stdio:"inherit"});
  service.on("exit",code=>{
    if (stopping || !production) process.exit(code??1);
    // In production the public data service is started again if it ever stops;
    // it used to stay down until the next republish.
    quick = Date.now()-started < 30000 ? quick+1 : 0;
    const delay = Math.min(30000, 1000+2000*quick);
    console.error(`Public API process stopped (code ${code}); starting it again in ${delay/1000}s`);
    setTimeout(start, delay);
  });
}
start();
for (const sig of ["SIGTERM","SIGINT"]) process.on(sig,()=>{ stopping = true; service.kill(sig); });
