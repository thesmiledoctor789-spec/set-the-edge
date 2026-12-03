import test from "node:test";
import assert from "node:assert/strict";
import { selectedAsset, mediaResponse } from "./public-media.mjs";
const digest="a".repeat(64),name="LV_SF_highlight_1920x1080.mp4";
const asset={sha256:digest,name,object:`sunday-ledger/workflow/kits/${digest}/${name}`,mime:"video/mp4",bytes:100};
const games=[{game_id:"2026_09_LV_SF",replay:{assets:[asset]}}];

test("only exact published highlight descriptors can be selected",()=>{
  assert.equal(selectedAsset(games,"2026_09_LV_SF",digest,name),asset);
  assert.equal(selectedAsset(games,"other",digest,name),undefined);
  assert.equal(selectedAsset(games,"2026_09_LV_SF",digest,"../private.pkl"),undefined);
  assert.equal(selectedAsset(games,"2026_09_LV_SF",digest,"LV_SF_full_1920x1080.mp4"),undefined);
  assert.equal(selectedAsset([{game_id:"2026_09_LV_SF",replay:{assets:[{...asset,object:"sunday-ledger/model/latest.json"}]}}],
    "2026_09_LV_SF",digest,name),undefined);
});

function response(){return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},end(){this.ended=true;}};}
test("unpublished/mutating and invalid range requests never touch storage",async()=>{
  let r=response();
  await mediaResponse({method:"GET",headers:{}},r,[],`/api/public/replay/2026_09_LV_SF/${digest}/${name}`);
  assert.equal(r.statusCode,404);
  r=response();await mediaResponse({method:"POST",headers:{}},r,games,"/api/public/replay/no");
  assert.equal(r.statusCode,405);
  process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID="test";
  r=response();await mediaResponse({method:"GET",headers:{range:"bytes=500-"}},r,games,`/api/public/replay/2026_09_LV_SF/${digest}/${name}`);
  assert.equal(r.statusCode,416);
  r=response();await mediaResponse({method:"HEAD",headers:{range:"bytes=10-19"}},r,games,`/api/public/replay/2026_09_LV_SF/${digest}/${name}`);
  assert.equal(r.statusCode,206);assert.equal(r.headers["Content-Length"],"10");
});
