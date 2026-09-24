/**
 * Base snapshot read 2026-09-24 from development player_provider_ids joined to
 * canonical_players: 233 active ESPN mappings, all using the
 * populate-espn-identities importer ID format; 232 have a nonempty team.
 * On 2026-09-24, 20 additional production canonical identities were matched
 * by the strict importer to unique ESPN roster/athlete records (some also had
 * a corroborated Sleeper ESPN link). Their ESPN source aliases, position and
 * team each agree with their current canonical identity. The teamless Mike
 * Davis record was excluded. No development/production canonical IDs are
 * carried across databases. IDs alone do not prove CDN image loads.
 *
 * To refresh: run the vetted ESPN importer against development, review its
 * unresolved/ambiguous output, then re-export ONLY verified active mappings
 * with active canonicals and complete name+position+team; compare against
 * production canonical identities read-only using the same strict planner.
 * Review duplicate IDs, ambiguous normalized identity keys, and team changes.
 * Do not auto-refresh on startup/request or import IDs into production.
 */
const VERIFIED_ESPN_HEADSHOTS_BASE: Readonly<Record<string, string>> = {
  QB: "Lamar Jackson|BAL|3916387;Josh Allen|BUF|3918298;Caleb Williams|CHI|4431611;Joe Burrow|CIN|3915511;Dak Prescott|DAL|2577417;Bo Nix|DEN|4426338;Jared Goff|DET|3046779;Jordan Love|GB|4036378;Daniel Jones|IND|3917792;Trevor Lawrence|JAX|4360310;Patrick Mahomes|KC|3139477;Justin Herbert|LAC|4038941;Matthew Stafford|LAR|12483;Malik Willis|MIA|4242512;Kyler Murray|MIN|3917315;Drake Maye|NE|4431452;Tyler Shough|NO|4360689;Jaxson Dart|NYG|4689114;Jalen Hurts|PHI|4040715;Brock Purdy|SF|4361741;Baker Mayfield|TB|3052587;Jayden Daniels|WAS|4426348",
  RB: "James Conner|ARI|3045147;Jeremiyah Love|ARI|4870808;Tyler Allgeier|ARI|4373626;Bijan Robinson|ATL|4430807;Brian Robinson|ATL|4241474;Derrick Henry|BAL|3043078;Justice Hill|BAL|4038441;James Cook|BUF|4379399;Ray Davis|BUF|4429501;Chuba Hubbard|CAR|4241416;Jonathon Brooks|CAR|4678008;D'Andre Swift|CHI|4259545;Kyle Monangai|CHI|4608686;Roschon Johnson|CHI|4426386;Chase Brown|CIN|4362238;Dylan Sampson|CLE|5081397;Quinshon Judkins|CLE|4685702;Raheim Sanders|CLE|4601080;Emari Demercado|DAL|4362478;Javonte Williams|DAL|4361579;Malik Davis|DAL|4240603;J.K. Dobbins|DEN|4241985;Jonah Coleman|DEN|4702555;RJ Harvey|DEN|4568490;Isiah Pacheco|DET|4361529;Jahmyr Gibbs|DET|4429795;Josh Jacobs|GB|4047365;Kaleb Johnson|GB|4819231;MarShawn Lloyd|GB|4429023;David Montgomery|HOU|4035538;Woody Marks|HOU|4429059;Jonathan Taylor|IND|4242335;Seth McGowan|IND|4686468;Bhayshul Tuten|JAX|4882093;Chris Rodriguez|JAX|4362619;LeQuint Allen|JAX|4911851;Emmett Johnson|KC|4832955;Kenneth Walker|KC|4567048;Keaton Mitchell|LAC|4596334;Kimani Vidal|LAC|4430968;Omarion Hampton|LAC|4685382;Blake Corum|LAR|4429096;Kyren Williams|LAR|4430737;Ashton Jeanty|LV|4890973;Mike Washington|LV|4686658;De'Von Achane|MIA|4429160;Aaron Jones|MIN|3042519;Demond Claiborne|MIN|4832846;Jordan Mason|MIN|4360569;Rhamondre Stevenson|NE|4569173;TreVeyon Henderson|NE|4432710;Alvin Kamara|NO|3054850;Kendre Miller|NO|4599739;Travis Etienne|NO|4239996;Cam Skattebo|NYG|4696981;Devin Singletary|NYG|4040761;Najee Harris|NYG|4241457;Tyrone Tracy|NYG|4360516;Braelon Allen|NYJ|4685247;Breece Hall|NYJ|4427366;Jaydon Blue|PHI|4685279;Saquon Barkley|PHI|3929630;Tank Bigsby|PHI|4429013;Jaylen Warren|PIT|4569987;Rico Dowdle|PIT|4038815;George Holani|SEA|4429835;Jadarian Price|SEA|4685512;Zach Charbonnet|SEA|4426385;Christian McCaffrey|SF|3117251;Jordan James|SF|4685397;Kaelon Black|SF|4696044;Bucky Irving|TB|4596448;Kenny Gainwell|TB|4371733;Sean Tucker|TB|4430871;Tony Pollard|TEN|3916148;Tyjae Spears|TEN|4428557;Jacory Croskey-Merritt|WAS|4575131;Kaytron Allen|WAS|4685246;Rachaad White|WAS|4697815",
  WR: "Kendrick Bourne|ARI|3045523;Marvin Harrison|ARI|4432708;Michael Wilson|ARI|4360761;Drake London|ATL|4426502;Ja'Kobi Lane|BAL|4870847;Rashod Bateman|BAL|4360939;Zay Flowers|BAL|4429615;DJ Moore|BUF|3915416;Khalil Shakir|BUF|4373678;Jalen Coker|CAR|4695883;Tetairoa McMillan|CAR|4685472;Luther Burden|CHI|4685278;Rome Odunze|CHI|4431299;Ja'Marr Chase|CIN|4362628;Tee Higgins|CIN|4239993;Denzel Boston|CLE|4832800;Jerry Jeudy|CLE|4241463;KC Concepcion|CLE|4870653;CeeDee Lamb|DAL|4241389;George Pickens|DAL|4426354;Ryan Flournoy|DAL|5083754;Courtland Sutton|DEN|3128429;Jaylen Waddle|DEN|4372016;Pat Bryant|DEN|4600981;Amon-Ra St. Brown|DET|4374302;Jameson Williams|DET|4426388;Christian Watson|GB|4248528;Jayden Reed|GB|4362249;Matthew Golden|GB|4701936;Kayshon Boutte|HOU|4429022;Nico Collins|HOU|4258173;Tank Dell|HOU|4366031;Alec Pierce|IND|4360078;Josh Downs|IND|4688813;Keenan Allen|IND|15818;Brian Thomas|JAX|4432773;Jakobi Meyers|JAX|3916433;Parker Washington|JAX|4432620;Cyrus Allen|KC|4912218;Rashee Rice|KC|4428331;Xavier Worthy|KC|4683062;Ladd McConkey|LAC|4612826;Quentin Johnston|LAC|4429025;Tre' Harris|LAC|4686612;Davante Adams|LAR|16800;Puka Nacua|LAR|4426515;Jalen Nailor|LV|4382466;Tre Tucker|LV|4428718;Caleb Douglas|MIA|4869645;Chris Bell|MIA|4869961;Malik Washington|MIA|4569603;Jauan Jennings|MIN|3886598;Jordan Addison|MIN|4429205;Justin Jefferson|MIN|4262921;A.J. Brown|NE|4047646;DeMario Douglas|NE|4427095;Mack Hollins|NE|2991662;Romeo Doubs|NE|4361432;Chris Olave|NO|4361370;Devaughn Vele|NO|4569559;Jordyn Tyson|NO|4880281;Darnell Mooney|NYG|4040655;Malachi Fields|NYG|4682648;Malik Nabers|NYG|4595348;Adonai Mitchell|NYJ|4597500;Garrett Wilson|NYJ|4569618;Omar Cooper|NYJ|4723820;DeVonta Smith|PHI|4241478;Dontayvion Wicks|PHI|4428850;Makai Lemon|PHI|4870795;DK Metcalf|PIT|4047650;Michael Pittman|PIT|4035687;Jaxon Smith-Njigba|SEA|4430878;Rashid Shaheed|SEA|4032473;De'Zhaun Stribling|SF|4710714;Deebo Samuel|SF|3126486;Mike Evans|SF|16737;Chris Godwin|TB|3116165;Emeka Egbuka|TB|4567750;Jalen McMillan|TB|4430834;Ted Hurst|TB|5220680;Carnell Tate|TEN|4871023;Wan'Dale Robinson|TEN|4569587;Antonio Williams|WAS|5081432;Stefon Diggs|WAS|2976212;Terry McLaurin|WAS|3121422",
  TE: "Trey McBride|ARI|4361307;Kyle Pitts|ATL|4360248;Mark Andrews|BAL|3116365;Dalton Kincaid|BUF|4385690;Colston Loveland|CHI|4723086;Harold Fannin|CLE|5083076;Jake Ferguson|DAL|4242355;Sam LaPorta|DET|4430027;Tucker Kraft|GB|4572680;Dalton Schultz|HOU|3117256;Tyler Warren|IND|4431459;Brenton Strange|JAX|4430539;Travis Kelce|KC|15847;David Njoku|LAC|3123076;Oronde Gadsden|LAC|4595342;Terrance Ferguson|LAR|4570037;Brock Bowers|LV|4432665;Michael Mayer|LV|4429086;T.J. Hockenson|MIN|4036133;Hunter Henry|NE|3046439;Juwan Johnson|NO|3929645;Isaiah Likely|NYG|4361050;Kenyon Sadiq|NYJ|5083315;Mason Taylor|NYJ|4808766;Dallas Goedert|PHI|3121023;Pat Freiermuth|PIT|4361411;George Kittle|SF|3040151;Chig Okonkwo|WAS|4360635",
  K: "Tyler Loop|BAL|4697745;Tyler Bass|BUF|3917232;Cairo Santos|CHI|17427;Evan McPherson|CIN|4360234;Brandon Aubrey|DAL|3953687;Jake Bates|DET|4689936;Trey Smack|GB|4869461;Ka'imi Fairbairn|HOU|2971573;Cam Little|JAX|4686361;Cameron Dicker|LAC|4362081;Harrison Mevis|LAR|4574716;Matt Gay|LV|4249087;Will Reichard|MIN|4567104;Andy Borregales|NE|4569923;Chris Boswell|PIT|17372;Jason Myers|SEA|2473037;Eddy Pineiro|SF|4034949",
};

// Unique matches from the 2026-09-24 ESPN roster/athlete fetch against current
// production canonicals. All 20 also matched ESPN name, position, and team;
// the importer independently corroborated 9 through Sleeper's ESPN ID.
const VERIFIED_ADDITIONS: Readonly<Record<string, string>> = {
  QB: "Bryce Young|CAR|4685720;Aaron Rodgers|PIT|8439;Geno Smith|NYJ|15864;Jameis Winston|NYG|2969939;Jacoby Brissett|ARI|2578570;Sam Darnold|SEA|3912547;Drew Lock|SEA|3924327;C.J. Stroud|HOU|4432577;Michael Penix|ATL|4360423;Cam Ward|TEN|4688380",
  RB: "Nicholas Singleton|TEN|4685555;Emanuel Wilson|SEA|4887558",
  WR: "Kalif Raymond|CHI|2973405;Cooper Kupp|SEA|2977187;Xavier Hutchinson|HOU|4686422;Keon Coleman|BUF|4635008;Jaylin Noel|HOU|4586312;Germie Bernard|PIT|4685261",
  TE: "AJ Barner|SEA|4576297",
  K: "Chase McLaughlin|TB|3150744",
};

export const VERIFIED_ESPN_HEADSHOTS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(VERIFIED_ESPN_HEADSHOTS_BASE).map(([position, entries]) => [
    position,
    `${entries};${VERIFIED_ADDITIONS[position]}`,
  ]),
);