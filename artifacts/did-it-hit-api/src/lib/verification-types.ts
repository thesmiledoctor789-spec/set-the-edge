export interface Candidate { player:string; team:string; position:string; score:number }
export interface MatchRow {
  bet_id:number; creator:string; player:string; week:number; season:string; posted_at:string;
  reference_result:string|null; result:string; team:string|null; opponent:string|null;
  game:string|null; kickoff:string|null; flags:string[]; excluded:boolean; reviewed:boolean;
  candidates:Candidate[]; line_status:string; verified_odds:number|null; verified_book:string|null;
  snapshot_time:string|null; closing_odds:number|null; clv_pct:number|null;
}
export interface Usage { spent:number; used:number|null; remaining:number|null; cache_hits:number }
export interface Report {
  id:number|null; status:string; rows:MatchRow[];
  estimate:{posted_times:number;event_groups:number;base_credits:number;max_credits:number;closing_credits:number;fallback_groups:number};
  usage:Usage; progress:{completed:number;total:number};
  summary:{found:number;not_found:number;flagged:number};
  sources:{roster:string;schedule:string}; errors:string[]; key_configured:boolean; action?:string;
  caps?:{opening:number;closing:number}; approved_cap?:number; completed_ids?:number[]; test_bet_id?:number;
}
