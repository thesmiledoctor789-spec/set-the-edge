import { test } from "node:test";
import assert from "node:assert/strict";
import type { StoredBet } from "@workspace/dih-db";
import type { OddsEvent } from "./historical-odds";
import { selectPrice } from "./automatic-odds";

const bet = { market_key:"spreads",line_point:-3.5,side:"home",selection:"Buffalo Bills -3.5",player_name:null } as StoredBet;
const event:OddsEvent = {
  id:"market-test",home_team:"Buffalo Bills",away_team:"Miami Dolphins",commence_time:"2026-11-01T18:00:00Z",
  bookmakers:[
    { key:"preferred",title:"Preferred",markets:[{key:"spreads",outcomes:[{name:"Buffalo Bills",price:-110,point:-5.5} as any]}] },
    { key:"alternate",title:"Alternate",markets:[{key:"alternate_spreads",outcomes:[{name:"Buffalo Bills",price:120,point:-4} as any]}] },
  ],
};
test("opening match snaps to nearest offered alternate without treating it as a claim",()=>{
  const price=selectPrice(event,bet,["preferred"],true)!;
  assert.equal(price.point,-4);
  assert.equal(price.odds,120);
  assert.equal(price.book,"alternate");
});
test("closing match cannot silently change the original verified point",()=>{
  assert.equal(selectPrice(event,bet,["preferred"]),undefined);
});
test("exact offered point wins; bookmaker preferences still break equal-point ties",()=>{
  const exact={...event,bookmakers:[...event.bookmakers!,{key:"exact",title:"Exact",markets:[{key:"spreads",outcomes:[{name:"Buffalo Bills",price:105,point:-3.5} as any]}]}]};
  assert.equal(selectPrice(exact,bet,["preferred"],true)?.book,"exact");
  const samePoint={...event,bookmakers:event.bookmakers!.map(b=>({...b,markets:[{key:"spreads",outcomes:[{name:"Buffalo Bills",price:-110,point:-4} as any]}]}))};
  assert.equal(selectPrice(samePoint,bet,["alternate","preferred"],true)?.book,"alternate");
});
