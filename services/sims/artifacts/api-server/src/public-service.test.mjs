import test from "node:test";
import assert from "node:assert/strict";
import { publicResponse, pageMetadata, metaTags, permit } from "./public-service.mjs";

function response() {
  const headers={};
  return {statusCode:200,headers,setHeader:(k,v)=>headers[k]=v,end(value){this.body=value;}};
}
test("all public mutation HTTP methods fail without opening a database",async()=>{
  for(const method of ["POST","PUT","PATCH","DELETE","OPTIONS"]) {
    const res=response(); await publicResponse({method},res);
    assert.equal(res.statusCode,405); assert.equal(res.headers.Allow,"GET, HEAD");
  }
});
test("missing reader secret fails closed without owner fallback",async()=>{
  const old=process.env.PUBLIC_DATABASE_URL;
  delete process.env.PUBLIC_DATABASE_URL; delete process.env.PUBLIC_READER_PASSWORD;
  process.env.DATABASE_URL="must-not-be-used";
  const res=response(); await publicResponse({method:"GET"},res);
  assert.equal(res.statusCode,503);
  assert.match(res.body,/No private data/); assert.doesNotMatch(res.body,/must-not-be-used/);
  if(old)process.env.PUBLIC_DATABASE_URL=old;
});
test("crawler metadata has branded social image and escaping",async()=>{
  const record=await pageMetadata("/record");
  assert.match(record.title,/Record/);
  const tags=metaTags({title:'<script>alert(1)</script>',description:'"bad"'},'https://example.test/');
  assert.match(tags,/twitter:card/); assert.match(tags,/share-preview.png/);
  assert.doesNotMatch(tags,/<script>/); assert.match(tags,/&lt;script&gt;/);
});
test("transport limiter is bounded and rejects excess requests",()=>{
  for(let i=0;i<120;i++) assert.equal(permit("test-a"),true);
  assert.equal(permit("test-a"),false);
  assert.equal(permit("test-b"),true);
});
