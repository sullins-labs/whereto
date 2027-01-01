/* WhereToLive. Plain script, no build step, no dependencies.
   data/places.json     written by the ETL every time it runs
   data/geography.json  written by scripts/build_geography.py, changes rarely
   Everything below runs in the visitor's browser. */
"use strict";

const CONTRACT_VERSION=1;
const PAGE=20;
const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)];
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const clamp=(v,lo=0,hi=100)=>Math.max(lo,Math.min(hi,v));
const n0=v=>Math.round(v).toLocaleString("en-US");
const money=v=>(v<0?"\u2212$":"$")+Math.abs(Math.round(v)).toLocaleString("en-US");
const kmoney=v=>Math.abs(v)>=1e6?"$"+(v/1e6).toFixed(2).replace(/0$/,"")+"M":(v<0?"\u2212$":"$")+n0(Math.abs(v)/1000)+"k";
const plural=(n,a,b)=>`${n.toLocaleString("en-US")} ${n===1?a:b||a+"s"}`;
const andList=a=>a.length<2?a.join(""):a.slice(0,-1).join(", ")+" and "+a[a.length-1];

const STATES={AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"};
const REGIONS={Northeast:"ME VT NH MA RI CT NY NJ PA MD DE DC",South:"VA WV NC SC GA FL KY TN AL MS AR LA OK TX",Midwest:"OH MI IN IL WI MN IA MO ND SD NE KS","Mountain West":"MT ID WY CO NM AZ UT NV","West Coast":"WA OR CA",Pacific:"AK HI"};
for(const k in REGIONS) REGIONS[k]=REGIONS[k].split(" ");

/* ---------- kinds of place ----------
   The pipeline's rings describe distance from any anchor, however small, so
   the middle of a 27,000-person county counted as a "city core". These use the
   same published inputs (USDA Rural-Urban code, density, position in the metro)
   to match what people mean by the words. drive_min 4 marks the anchor county. */
const KIND={bigcity:"Big city",suburb:"Suburb",smallcity:"Smaller city",town:"Town",rural:"Rural"};
const VET={bigcity:1.12,suburb:1.05,smallcity:1,town:.93,rural:.88};
function kindOf(p,g){
  const r=p.rucc,d=p.density;
  if(r===1&&(p.drive_min===4||d>=6000||(d>=2500&&g.big[1]<5))) return "bigcity";
  if(r===1&&(d>=150||(p.ring<=1&&p.population>=500000))) return "suburb";
  if(r<=3&&p.ring<=1) return "smallcity";
  if(r<=7&&d>=20) return "town";
  return "rural";
}

const BOROUGH={"36061":"Manhattan","36047":"Brooklyn","36081":"Queens","36005":"The Bronx","36085":"Staten Island"};
let PLACES=[],BY_ID=new Map(),GEO=null,META=null;

/* One record per county. null means "not known", and stays null all the way to
   the page: a missing figure is never filled with a typical one. */
function placeFrom(p,g){
  const kind=kindOf(p,g);
  const own=p.cbsa&&p.drive_min===4?p.anchor_name.split(/[-,\/]/)[0]:"";
  const city=BOROUGH[p.fips]||g.city||own;
  const name=p.name.replace(/, [^,]+$/,"");
  const ln=Math.log10;
  return {
    id:p.fips,name,st:p.state,title:`${name}, ${p.state}`,city,kind,
    group:p.cbsa?"m"+p.cbsa:"c"+p.fips,
    metro:p.cbsa?p.cbsa_name:"",near:p.cbsa?"":p.anchor_name,
    pop:p.population,homeK:p.median_home_value/1000,rent:p.rent_monthly??null,
    sumHigh:p.summer_high_f,winLow:p.winter_low_f,precip:p.precip_in,
    commute:g.drive_min??p.drive_min,
    hazard:p.hazard_score??null,insRate:p.insurance_rate??.005,
    hz:{Wildfire:p.wildfire,Flooding:p.flood,Hurricane:p.hurricane,Tornado:p.tornado,Earthquake:p.earthquake,"Extreme heat":p.heat_wave},
    income:p.median_household_income,jobless:p.unemployment_rate,lean:p.local_lean??null,air:p.air_days_over??null,pupil:p.spend_per_pupil??null,
    ocean:g.ocean_mi,lake:g.lake_mi??null,relief:g.relief_ft,trees:g.forest_pct,
    reach:g.reach_k,big:g.big,density:p.density,rpp:p.rpp,
    caveats:(p.caveats||[]).filter(c=>!/^drive time/.test(c)),
    b:{vetM:VET[kind]},
    a:{rpp:p.rpp,stateTax:p.income_top_rate??0,propTax:p.property_effective??1,salesTax:p.sales_combined??0,
       retireCode:p.retire_code??2,preK:p.prek_coverage_pct??0,tuition:p.tuition_instate??11200,
       grantAid:p.grant_aid_per_student??0,medicaid:p.medicaid_expansion?1:0,leave:p.paid_family_leave?1:0,
       seniorBreak:p.senior_property_relief_pct??0},
    /* 0 to 100 on a fixed scale, so "near the coast" means near the coast and
       not "nearer than the typical county", which is 300 miles away. */
    v:{
      ocean:Math.max(100*Math.exp(-g.ocean_mi/45),g.lake_mi==null?0:60*Math.exp(-g.lake_mi/30)),
      mountains:clamp(g.relief_ft/40),
      trees:clamp(g.forest_pct/.75),
      space:100-clamp((ln(Math.max(1,p.density))-.7)/2.8*100),
      walk:100*Math.pow(clamp((ln(Math.max(1,p.density))-1)/3.3,0,1),1.5),
      city:clamp((ln(Math.max(1,g.reach_k))-1.7)/2*100),
      air:p.air_days_over==null?null:clamp(100-p.air_days_over*3)
    }
  };
}

/* ---------- priorities ---------- */
const FACTORS=[
  {k:"afford",label:"Money left over",hint:"after taxes, housing and living costs",say:(L,e)=>`${money(e.leftover)} a year`},
  {k:"taxes",label:"Low taxes",hint:"state and local, less what you get back",say:(L,e)=>`${(e.netGov/Math.max(1,e.gross)*100).toFixed(1)}% of income`},
  {k:"economy",label:"Healthy local economy",hint:"household incomes and unemployment",say:L=>`${kmoney(L.income)} typical income, ${L.jobless.toFixed(1)}% unemployed`},
  {k:"climate",label:"Weather",hint:"stays inside the limits you set below",say:L=>`${n0(L.sumHigh)}\u00b0 summer, ${n0(L.winLow)}\u00b0 winter`},
  {k:"schools",label:"School funding",hint:"spending per pupil, not test scores",say:L=>L.pupil==null?null:`${money(L.pupil)} per pupil`},
  {k:"city",label:"City life close by",hint:"how many people are in reach",say:L=>L.big[1]<8?`in or beside ${L.big[0]}`:`${n0(L.big[1])} miles to ${L.big[0]}`},
  {k:"walk",label:"Walkable",hint:"judged by how densely built it is",say:L=>`${n0(L.density)} people per sq mile`},
  {k:"space",label:"Space and quiet",hint:"few people per square mile",say:L=>`${n0(L.density)} people per sq mile`},
  {k:"ocean",label:"Near the coast",hint:"ocean and big bays, lakes in part",say:L=>L.lake!=null&&60*Math.exp(-L.lake/30)>100*Math.exp(-L.ocean/45)?(L.lake<2?"on a Great Lake":`${n0(L.lake)} miles to a Great Lake`):L.ocean<2?"on the coast":`${n0(L.ocean)} miles`},
  {k:"mountains",label:"Mountains",hint:"height of the land within 25 miles",say:L=>`${n0(L.relief)} ft of rise nearby`},
  {k:"trees",label:"Woods and trees",hint:"tree cover within 15 miles",say:L=>`${n0(L.trees)}% tree cover`},
  {k:"hazard",label:"Low disaster risk",hint:"fire, flood, storms, quakes",say:L=>L.hazard==null?null:`risk ${n0(L.hazard)} of 100`},
  {k:"air",label:"Clean air",hint:"days over the federal limit",say:L=>L.air==null?null:`${plural(L.air,"bad-air day")} a year`}
];
const POLITICS={k:"politics",label:"Local politics",say:L=>L.lean==null?null:leanWord(L.lean)};
const leanWord=v=>v>=65?"strongly Democratic":v>=55?"leans Democratic":v>45?"evenly split":v>35?"leans Republican":"strongly Republican";

/* Each starting point picks a few things to care a lot about. Turning
   everything up would flatten the ranking and hide what matters. */
const PHASES={
  early:  {a:1,k:0,w:{afford:5,city:5,economy:5,walk:2}},
  nokids: {a:2,k:0,w:{afford:5,climate:5,city:2,economy:2,trees:2}},
  kids:   {a:2,k:2,w:{afford:5,schools:5,economy:5,city:2,climate:2,hazard:2}},
  empty:  {a:2,k:0,w:{climate:5,afford:5,city:2,economy:2,trees:2,ocean:2}},
  retired:{a:2,k:0,w:{climate:5,afford:5,city:2,taxes:2,hazard:2,economy:2}}
};
const fresh=()=>({
  phase:null,weights:{},sumTarget:88,winTarget:25,politics:null,
  income:100000,ss:40000,wd:40000,adults:2,kids:0,dogs:0,cats:0,
  tenure:"own",portable:"remote",kinds:[],allrings:false,
  maxhome:0,maxrent:0,maxbig:0,area:"all"
});
let state=fresh(),saved=[],shown=PAGE,openId=null,last={res:[],rank:new Map(),all:new Map()};

/* ---------- tax ---------- */
const BR={joint:{sd:30000,b:[[23850,.10],[96950,.12],[206700,.22],[394600,.24],[501050,.32],[751600,.35],[Infinity,.37]]},
          single:{sd:15000,b:[[11925,.10],[48475,.12],[103350,.22],[197300,.24],[250525,.32],[626350,.35],[Infinity,.37]]}};
/* Memoised. With portable income the taxable base is identical in all 3,144
   places, so this ran the bracket walk three thousand times to get the same
   answer. Keyed on the inputs, cleared never; the space is tiny. */
const _fedCache=new Map();
function federalTax(inc,people){
  const k=Math.round(inc)+"|"+people;
  const hit=_fedCache.get(k);
  if(hit!==undefined) return hit;
  const v=_federalTax(inc,people);
  _fedCache.set(k,v);
  return v;
}
function _federalTax(inc,people){
  const t=people>=2?BR.joint:BR.single;
  let taxable=Math.max(0,inc-t.sd),tax=0,prev=0;
  for(const [c,rate] of t.b){ if(taxable<=prev)break; tax+=(Math.min(taxable,c)-prev)*rate; prev=c; }
  return tax;
}
/* retireCode: 0 no state income tax · 1 exempts Social Security and most
   retirement income · 2 exempts Social Security only · 3 still taxes part
   of Social Security */
const RETIRE_NOTE=["No state income tax at all",
                   "Exempts Social Security and most retirement income",
                   "Exempts Social Security, taxes withdrawals",
                   "Taxes withdrawals and part of Social Security"];

/* What the state hands back.
   Treating tax as pure cost is the standard mistake: a low-tax state that
   makes you buy pre-K, community college and a second car privately can cost
   a household more than a high-tax state that supplies them. Every line here
   is money this household would otherwise spend, not a general public good. */
function publicValue(L,s,gross,propTax){
  const a=L.a, v={};
  /* roughly two of eighteen childhood years fall in the pre-K window */
  v.prek   = s.kids*(2/18)*11500*(a.preK/100);
  /* four years of in-state public tuition, net of state grant aid,
     against the national average, spread across the childhood years */
  v.college= s.kids*Math.max(-6000,(11200-(a.tuition-a.grantAid)))*4/18;
  /* coverage support falls away as income rises */
  const need=Math.max(0,Math.min(1,(125000-gross)/95000));
  v.health = a.medicaid*3200*s.adults*need;
  /* transit good enough to run one car instead of two. Capped at a single
     vehicle: the model already charges driving separately, and crediting two
     cars while charging for petrol counts the same money twice. */
  v.transit= s.adults>1 ? Math.max(0,Math.min(1,(L.v.walk-58)/38))*10500 : 0;
  v.leave  = s.phase==="kids" ? a.leave*1800 : 0;
  /* A share of this county's actual property tax bill, not a share of a flat
     national figure. Relief is worth what the tax is worth, so a freeze in a
     high-tax county is worth several times the same freeze in a low-tax one,
     and the old constant flattened exactly that difference away. Renters get
     nothing because propTax is zero for them, which was the other half of the
     mistake: the previous version credited property tax relief to households
     that pay no property tax. */
  v.senior = s.phase==="retired" ? (propTax||0)*a.seniorBreak : 0;
  v.total  = v.prek+v.college+v.health+v.transit+v.leave+v.senior;
  return v;
}

function economics(L,s){
  const a=L.a, retired=s.phase==="retired";
  const people=s.adults+s.kids;
  const wageIndex=(retired||s.portable==="remote")?1:(0.35+0.65*(a.rpp/100));

  let gross,fedBase,stateBase;
  if(retired){
    gross=s.ss+s.wd;
    fedBase=s.wd+s.ss*0.85;
    stateBase = a.retireCode===0||a.retireCode===1 ? 0
              : a.retireCode===2 ? s.wd
              : s.wd+s.ss*0.5;
  } else {
    gross=s.income*wageIndex;
    fedBase=gross; stateBase=gross;
  }

  const fedGross=federalTax(fedBase,s.adults);
  const childCredit=retired?0:Math.min(fedGross,s.kids*2000);
  const fed=fedGross-childCredit;
  const stateInc=stateBase*a.stateTax/100;
  const price=L.homeK*1000;

  let housing,propTax=0,insurance=0;
  if(s.tenure==="own"){
    propTax=price*a.propTax/100;
    insurance=price*L.insRate;
    housing=price*0.8*0.0063207*12+propTax+insurance+price*0.01;
  } else {
    /* renters pay it too, just folded into the rent */
    insurance=price*L.insRate*0.25;
    housing=L.rent*12*(people<=2?0.85:people<=4?1:1.2);
  }

  /* OECD-modified equivalence: the second adult and each child cost real
     money, but not a whole extra adult's worth */
  const equiv=1+0.7*Math.max(0,s.adults-1)+0.5*s.kids;
  const baseLiving=17000*equiv*(a.rpp/100);

  /* Veterinary and pet costs track local price levels and run higher in
     dense areas, where practice overheads are higher */
  const petIndex=(0.60+0.40*a.rpp/100)*L.b.vetM;
  const pets=(s.dogs*1700+s.cats*950)*petIndex;

  /* The full figure is a daily commute. Someone who works remotely or has
     retired doesn't make that trip, so they are charged one trip a week. */
  const trips=(retired||s.portable==="remote")?0.2:1;
  const driving=(L.commute/10)*900*Math.min(2,s.adults)*trips;
  const salesTax=(baseLiving+pets)*0.60*a.salesTax/100;
  const living=baseLiving+pets+driving+salesTax;

  const stateLocalTax=stateInc+propTax+salesTax;
  const pub=publicValue(L,s,gross,propTax);
  const netGov=stateLocalTax-pub.total;
  const net=gross-fed-stateInc;
  return {retired,people,wageIndex,gross,fedGross,childCredit,fed,stateInc,propTax,insurance,salesTax,
          stateLocalTax,pub,netGov,housing,driving,baseLiving,pets,petIndex,living,net,
          leftover:net-housing-living+pub.total};
}

/* ---------- scoring ---------- */
/* One-sided on purpose: the sliders are limits, so a milder summer or winter
   than the limit is simply fine. Four points off per degree past it. */
const climateFit=(L,s)=>clamp(100-4*(Math.max(0,L.sumHigh-s.sumTarget)+Math.max(0,s.winTarget-L.winLow)*.75));
/* Symmetric: -2 matches a strongly Republican county exactly as well as +2
   matches a strongly Democratic one. Choosing "Not a factor" removes it, where
   the old "mixed or not a factor" quietly favored evenly split counties. */
const politicsFit=(L,s)=>L.lean==null?null:clamp(100-Math.abs(L.lean-(50+s.politics*12))*2.5*(s.politics===2&&L.lean>74||s.politics===-2&&L.lean<26?0:1));

function percentiles(vals){
  /* Was a linear scan per element, which is O(n²). Invisible at 300 places
     and 107 ms per render at 3,144, enough to make a slider feel broken.
     Sort once, walk the ties, scatter back. Same numbers, 5x faster. */
  const idx=vals.map((v,i)=>[v,i]).sort((a,b)=>a[0]-b[0]);
  const out=new Array(vals.length);
  let i=0;
  while(i<idx.length){
    let j=i;
    while(j+1<idx.length && idx[j+1][0]===idx[i][0]) j++;
    const pct=((i+j+1)/2)/idx.length*100;
    for(let k=i;k<=j;k++) out[idx[k][1]]=pct;
    i=j+1;
  }
  return out;
}


const rankOf=vals=>{                 // percentile among the known, null for the rest
  const known=[];vals.forEach((v,i)=>{if(v!=null)known.push(i);});
  const p=percentiles(known.map(i=>vals[i])),out=new Array(vals.length).fill(null);
  known.forEach((i,j)=>{out[i]=p[j];});
  return out;
};
let FIXED=null;
const mean2=(a,b)=>a.map((v,i)=>v*.7+b[i]*.3);
function computeFixed(){
  /* School spending is adjusted for local prices, and tops out at 130% of the
     typical county. Past that, high figures mostly mean a shrinking district
     spreading fixed costs over few pupils. */
  const real=L=>L.pupil/(L.rpp/100);
  const sorted=PLACES.filter(L=>L.pupil!=null).map(real).sort((a,b)=>a-b),typical=sorted[sorted.length>>1];
  FIXED={
    schools:PLACES.map(L=>L.pupil==null?null:clamp((real(L)/typical-.6)/.7*100)),
    economy:mean2(rankOf(PLACES.map(L=>L.income/(L.rpp/100))),rankOf(PLACES.map(L=>-L.jobless))),
    hazard:rankOf(PLACES.map(L=>L.hazard==null?null:-L.hazard))
  };
  for(const k of ["ocean","mountains","trees","space","walk","city","air"]) FIXED[k]=PLACES.map(L=>L.v[k]);
}
const WEIGHT={0:0,2:2,5:8};
const active=()=>{
  const f=FACTORS.filter(f=>state.weights[f.k]);
  return state.politics==null?f:[...f,POLITICS];
};
const weightOf=f=>f===POLITICS?WEIGHT[5]:WEIGHT[state.weights[f.k]||0];

/* Weighted power mean with p below 1, so a place can't fully buy its way out of
   being poor at something you said matters. Unknown factors drop out of that
   county's own average. */
function scoreAll(){
  const econ=PLACES.map(L=>economics(L,state));
  const sc={...FIXED,
    /* Having a third of your income left is full marks. Ranking on the amount
       alone sent everyone to the cheapest counties in the country, because
       there was always another dollar to save. */
    afford:econ.map(e=>clamp(e.leftover/Math.max(1,e.gross)*300)),
    taxes:rankOf(econ.map(e=>-(e.netGov/Math.max(1,e.gross)))),
    climate:PLACES.map(L=>climateFit(L,state))};
  if(state.politics!=null) sc.politics=PLACES.map(L=>politicsFit(L,state));
  const on=active(),P=.65;
  return PLACES.map((L,i)=>{
    const scores={};let sum=0,tw=0;
    for(const f of on){
      const v=sc[f.k][i];scores[f.k]=v;
      if(v==null) continue;
      const w=weightOf(f);tw+=w;sum+=w*Math.pow(Math.max(1,v),P);
    }
    return {L,econ:econ[i],scores,fit:tw?Math.pow(sum/tw,1/P):0};
  });
}

/* Why a place is out, in words, or "" when it is in. */
function outside(L){
  const s=state;
  if(s.kinds.length&&!s.kinds.includes(L.kind)) return `it is ${KIND[L.kind].toLowerCase()==="rural"?"rural":"a "+KIND[L.kind].toLowerCase()}, which you didn't pick`;
  if(s.tenure==="own"&&s.maxhome&&L.homeK*1000>s.maxhome) return "homes cost more than your limit";
  if(s.tenure==="rent"&&L.rent==null) return "its rent isn't known";
  if(s.tenure==="rent"&&s.maxrent&&L.rent>s.maxrent) return "rent is above your limit";
  if(s.maxbig&&L.big[1]>s.maxbig) return "it is too far from a big city";
  if(s.area!=="all"&&L.st!==s.area&&!(REGIONS[s.area]||[]).includes(L.st)) return "it is outside the part of the country you picked";
  return "";
}

/* ---------- words ---------- */
const lower=f=>f.label.toLowerCase();
function strengths(r){
  const on=active().filter(f=>r.scores[f.k]!=null);
  return {
    good:on.filter(f=>r.scores[f.k]>=65).sort((a,b)=>r.scores[b.k]*weightOf(b)-r.scores[a.k]*weightOf(a)).slice(0,3),
    bad:on.filter(f=>r.scores[f.k]<35).sort((a,b)=>weightOf(b)-weightOf(a)||r.scores[a.k]-r.scores[b.k]).slice(0,2)
  };
}
function whereLine(L){
  const bits=[];
  /* Most people know a city, not a county, so name one wherever we can. */
  const metro=(L.metro||L.near).split(/[-,\/]/)[0];
  if(L.city&&L.city!==L.name) bits.push(L.city);
  else if(!L.city&&metro&&metro!==L.big[0]) bits.push(`Near ${metro}`);
  bits.push(KIND[L.kind]);
  if(L.kind!=="bigcity") bits.push(L.big[1]<8?`beside ${L.big[0]}`:`${n0(L.big[1])} miles from ${L.big[0]}`);
  return bits.join(" \u00b7 ");
}

/* ---------- render ---------- */
function render(){
  const ready=!!state.phase;
  $("#rest").hidden=!ready;
  for(const id of ["#share","#allWrap","#mapKey"]) $(id).hidden=!ready;
  syncForm();
  if(!PLACES.length) return;
  if(!ready){
    $("#headline").textContent="Start with one answer";
    $("#rcount").textContent="Tell us where you are in life, and the map and a ranked list fill in here. Or look up a place you already have in mind.";
    $("#rows").innerHTML="";$("#more").hidden=true;
    last={res:[],rank:new Map(),all:new Map()};
    drawMap();updateJump();updateSaved();return;
  }
  const all=scoreAll();
  const any=active().length>0;
  const inside=any?all.filter(r=>!outside(r.L)).sort((a,b)=>b.fit-a.fit):[];
  let res=inside;
  if(!state.allrings){
    const seen=new Set();
    res=inside.filter(r=>!seen.has(r.L.group)&&seen.add(r.L.group));
  }
  last={res,inside,rank:new Map(inside.map((r,i)=>[r.L.id,i+1])),all:new Map(all.map(r=>[r.L.id,r]))};

  if(!any){
    $("#headline").textContent="Turn on at least one priority";
    $("#rcount").textContent="Under \u201cWhat matters to you?\u201d, set anything to Some or A lot.";
  }else if(!res.length){
    $("#headline").textContent="Nothing fits inside those limits";
    $("#rcount").textContent="";
  }else{
    $("#headline").textContent="Your best matches";
    $("#rcount").textContent=(inside.length===PLACES.length?`All ${n0(PLACES.length)} counties are ranked.`:`${plural(inside.length,"county fits","counties fit")} your limits.`)+
      (state.allrings||res.length===inside.length?"":" The list shows the best one in each metro area.");
  }
  $("#rows").innerHTML=!any?"":!res.length
    ?`<li class="empty">Loosen one of your limits to bring places back.<br><button type="button" class="btn-quiet" id="clearLimits">Clear all limits</button></li>`
    :res.slice(0,shown).map((r,i)=>rowHtml(r,i+1)).join("");
  const left=res.length-shown;
  $("#more").hidden=!(any&&left>0);
  $("#more").textContent=`Show ${Math.min(PAGE,left)} more`;
  drawMap();updateJump();updateSaved();store();
}
function rowHtml(r,i){
  const L=r.L,{good,bad}=strengths(r),lo=r.econ.leftover;
  return `<li class="row"><span class="rank" aria-hidden="true">${i}</span>
    <div><h3><button type="button" data-open="${L.id}">${esc(L.title)}</button></h3>
      <p class="sub">${esc(whereLine(L))}</p>
      <p class="nums"><span>${state.tenure==="own"?`Home <b>${kmoney(L.homeK*1000)}</b>`:`Rent <b>${L.rent==null?"not known":money(L.rent)}</b>`}</span>
        <span class="${lo<0?"bad":""}">${lo<0?`Short <b>${kmoney(-lo)}</b>`:`Left over <b>${kmoney(lo)}</b>`} a year</span>
        <span>Summer <b>${n0(L.sumHigh)}\u00b0</b></span><span>Winter <b>${n0(L.winLow)}\u00b0</b></span></p>
      <p class="why">${good.length?`Strong on ${esc(andList(good.map(lower)))}.`:""}${bad.length?` <span class="bad">Weak on ${esc(andList(bad.map(lower)))}.</span>`:""}</p></div>
    <div class="fit"><b>${Math.round(r.fit)}</b><span>of 100</span></div>
    ${saveBtn(L)}</li>`;
}
const saveBtn=L=>`<button type="button" class="save" data-save="${L.id}" aria-pressed="${saved.includes(L.id)}" aria-label="${saved.includes(L.id)?"Remove":"Save"} ${esc(L.title)}">${saved.includes(L.id)?"Saved":"Save"}</button>`;

/* ---------- form ---------- */
const press=(box,test)=>$$(box+" button").forEach(b=>b.setAttribute("aria-pressed",String(!!test(b.dataset.v))));
const LEVELS=[[0,"Skip"],[2,"Some"],[5,"A lot"]];
function buildForm(){
  $("#weights").innerHTML=FACTORS.map(f=>`<div class="wrow"><span id="w-${f.k}">${f.label}<em>${f.hint}</em></span>
    <div class="seg" role="group" aria-labelledby="w-${f.k}">${LEVELS.map(([v,t])=>`<button type="button" data-f="${f.k}" data-v="${v}">${t}</button>`).join("")}</div></div>`).join("");
  $("#maxhome").innerHTML=`<option value="0">No limit</option>`+[150,200,250,300,350,400,500,600,750,1000,1500].map(k=>`<option value="${k*1000}">${k<1000?"$"+k+",000":"$"+(k/1000)+" million"}</option>`).join("");
  $("#maxrent").innerHTML=`<option value="0">No limit</option>`+[800,1000,1250,1500,1750,2000,2500,3000].map(k=>`<option value="${k}">${money(k)} a month</option>`).join("");
  $("#area").innerHTML=`<option value="all">Anywhere</option><optgroup label="Regions">${Object.keys(REGIONS).map(r=>`<option>${r}</option>`).join("")}</optgroup><optgroup label="States">${Object.entries(STATES).map(([k,v])=>`<option value="${k}">${v}</option>`).join("")}</optgroup>`;
}
const CITIES=[["Phoenix","04013"],["Las Vegas","32003"],["Houston","48201"],["Atlanta","13121"],["Washington","11001"],["New York","36061"],["Chicago","17031"],["Denver","08031"],["Seattle","53033"],["San Diego","06073"],["Miami","12086"],["Minneapolis","27053"],["Portland, Oregon","41051"],["Nashville","47037"],["Boston","25025"],["Austin","48453"]];
function like(key,v){
  let best=null;
  for(const [n,id] of CITIES){const L=BY_ID.get(id);if(L&&(!best||Math.abs(L[key]-v)<best[0]))best=[Math.abs(L[key]-v),n,L[key]];}
  return best&&best[0]<=4?`About like ${best[1]}, which averages ${n0(best[2])}\u00b0.`:"";
}
function syncForm(){
  const s=state,ret=s.phase==="retired";
  press("#phase",v=>v===s.phase);press("#tenure",v=>v===s.tenure);press("#portable",v=>v===s.portable);
  press("#kinds",v=>s.kinds.includes(v));press("#politics",v=>v===(s.politics==null?"off":String(s.politics)));
  $$("[data-f]").forEach(b=>b.setAttribute("aria-pressed",String(+b.dataset.v===(s.weights[b.dataset.f]||0))));
  $$("[data-when]").forEach(e=>{const w=e.dataset.when;e.hidden=w==="retired"?!ret:w==="working"?ret:w!==s.tenure;});
  for(const k of ["income","ss","wd"]){const e=$("#"+k);if(e!==document.activeElement)e.value=n0(s[k]);}
  for(const k of ["adults","kids","dogs","cats"]){const e=$("#"+k);if(e!==document.activeElement)e.value=s[k];}
  for(const k of ["sumTarget","winTarget","maxhome","maxrent","maxbig","area"])$("#"+k).value=s[k];
  $("#allrings").checked=s.allrings;
  $("#sumOut").textContent=`up to ${s.sumTarget}\u00b0F`;$("#winOut").textContent=`down to ${s.winTarget}\u00b0F`;
  $("#sumLike").textContent=like("sumHigh",s.sumTarget);$("#winLike").textContent=like("winLow",s.winTarget);
  $("#weatherSet").hidden=!s.weights.climate;
  const pets=s.dogs+s.cats;
  $("#sumHouse").textContent=plural(s.adults,"adult")+", "+plural(s.kids,"child","children")+(pets?", "+plural(pets,"pet"):"");
  $("#sumPol").textContent=s.politics==null?"Not a factor":$(`#politics [data-v="${s.politics}"]`).textContent;
  const lots=Object.values(s.weights).filter(v=>v===5).length;
  $("#weightHint").textContent=lots>5?`${lots} things are set to \u201cA lot\u201d. The fewer you pick, the clearer the ranking.`:"\u201cA lot\u201d counts four times as much as \u201cSome\u201d.";
}
const change=(o={})=>{Object.assign(state,o);shown=PAGE;render();};
let raf=0;const soon=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>change());};

function wire(){
  $("#ask").addEventListener("submit",e=>e.preventDefault());
  const chips=(box,fn)=>$(box).addEventListener("click",e=>{const b=e.target.closest("button");if(b){fn(b.dataset.v);}});
  chips("#phase",v=>{const p=PHASES[v];change({phase:v,weights:{...p.w},adults:p.a,kids:p.k});});
  chips("#tenure",v=>change({tenure:v}));chips("#portable",v=>change({portable:v}));
  chips("#kinds",v=>change({kinds:state.kinds.includes(v)?state.kinds.filter(k=>k!==v):[...state.kinds,v]}));
  chips("#politics",v=>change({politics:v==="off"?null:+v}));
  $("#weights").addEventListener("click",e=>{const b=e.target.closest("[data-f]");if(b){state.weights[b.dataset.f]=+b.dataset.v;change();}});
  $("#reset").addEventListener("click",()=>change({weights:{...PHASES[state.phase].w}}));
  $("#startOver").addEventListener("click",()=>{state=fresh();change();scrollTo(0,0);$("#phase button").focus();});
  for(const k of ["income","ss","wd"]){
    $("#"+k).addEventListener("input",e=>{state[k]=Math.min(1e8,+e.target.value.replace(/[^\d]/g,"")||0);soon();});
    $("#"+k).addEventListener("blur",e=>{e.target.value=n0(state[k]);});
  }
  for(const [k,lo,hi] of [["adults",1,6],["kids",0,8],["dogs",0,8],["cats",0,8]]){
    $("#"+k).addEventListener("input",e=>{state[k]=Math.round(clamp(+e.target.value||lo,lo,hi));soon();});
    $("#"+k).addEventListener("blur",e=>{e.target.value=state[k];});
  }
  for(const k of ["sumTarget","winTarget"])$("#"+k).addEventListener("input",e=>{state[k]=+e.target.value;soon();});
  for(const k of ["maxhome","maxrent","maxbig"])$("#"+k).addEventListener("change",e=>change({[k]:+e.target.value}));
  $("#area").addEventListener("change",e=>change({area:e.target.value}));
  $("#allrings").addEventListener("change",e=>change({allrings:e.target.checked}));
  $("#more").addEventListener("click",()=>{const from=shown;shown+=PAGE;render();$$("[data-open]")[from]?.focus();});
  document.addEventListener("click",e=>{
    const o=e.target.closest("[data-open]"),s=e.target.closest("[data-save]");
    if(s) toggleSave(s.dataset.save);
    else if(o){$("#compare").close();openPlace(o.dataset.open);}
    else if(e.target.id==="clearLimits") change({kinds:[],maxhome:0,maxrent:0,maxbig:0,area:"all"});
    else if(e.target.closest("[data-close]")||e.target.nodeName==="DIALOG") e.target.closest("dialog").close();
  });
  $("#sheet").addEventListener("close",()=>{openId=null;drawMap();});
  $("#openCompare").addEventListener("click",openCompare);
  $("#share").addEventListener("click",share);
  $("#jumpBtn").addEventListener("click",()=>($("#jumpBtn").dataset.to==="ask"?$("#ask"):$("#results")).scrollIntoView());
  addEventListener("scroll",updateJump,{passive:true});
  addEventListener("resize",()=>{updateJump();drawMap();});
  wireFind();wireMap();
}
function updateJump(){
  const there=$("#results").getBoundingClientRect().top<innerHeight*.5;
  $("#jump").hidden=!state.phase||!PLACES.length;
  $("#jumpBtn").dataset.to=there?"ask":"results";
  const n=last.inside?last.inside.length:0;
  $("#jumpBtn").textContent=there?"Change my answers":n?"See my matches":"See results";
}

/* ---------- look up a place ---------- */
function wireFind(){
  const box=$("#find"),list=$("#findList");let hits=[],at=-1;
  const norm=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f.']/g,"").replace(/\bsaint\b/g,"st");
  const shut=()=>{list.hidden=true;box.setAttribute("aria-expanded","false");box.removeAttribute("aria-activedescendant");at=-1;};
  const mark=()=>{[...list.children].forEach((li,i)=>{li.setAttribute("aria-selected",String(i===at));if(i===at){box.setAttribute("aria-activedescendant",li.id);li.scrollIntoView({block:"nearest"});}});};
  const go=L=>{shut();box.value="";openPlace(L.id);};
  box.addEventListener("input",()=>{
    const q=norm(box.value.trim());if(q.length<2||!PLACES.length){shut();return;}
    const parts=q.split(/[\s,]+/).filter(Boolean);
    hits=PLACES.map(L=>{
      const full=norm(`${L.city} ${L.name} ${L.st} ${STATES[L.st]} ${L.metro}`).split(/[\s,\/-]+/);
      if(!parts.every(p=>full.some(w=>w.startsWith(p)))) return null;
      const first=norm(L.city).startsWith(q)||norm(L.title).startsWith(q)||norm(L.city+" "+L.st).startsWith(parts.join(" "))?1:0;
      return [first,L.pop,L];
    }).filter(Boolean).sort((a,b)=>b[0]-a[0]||b[1]-a[1]).slice(0,8).map(x=>x[2]);
    list.innerHTML=hits.length?hits.map((L,i)=>`<li role="option" id="f${i}" data-i="${i}" aria-selected="false">${esc(L.title)}<small>${esc(whereLine(L))}</small></li>`).join("")
      :`<li class="none" role="option" aria-disabled="true">No match. Only larger cities are listed by name, so try the county.</li>`;
    at=-1;list.hidden=false;box.setAttribute("aria-expanded","true");
  });
  box.addEventListener("keydown",e=>{
    if(list.hidden||!hits.length)return;
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();at=(at+(e.key==="ArrowDown"?1:-1)+hits.length)%hits.length;mark();}
    else if(e.key==="Enter"){e.preventDefault();go(hits[Math.max(0,at)]);}
    else if(e.key==="Escape"){e.preventDefault();shut();}
  });
  list.addEventListener("mousedown",e=>e.preventDefault());
  list.addEventListener("click",e=>{const li=e.target.closest("[data-i]");if(li)go(hits[+li.dataset.i]);});
  box.addEventListener("blur",shut);
}

/* ---------- map ---------- */
let SHAPES=[],BLANK=[],BORDERS=null,hover=null;
function buildMap(){
  const arcs=GEO.arcs.map(a=>{const o=[];let x=0,y=0;for(let i=0;i<a.length;i+=2){x+=a[i];y+=a[i+1];o.push(x/10,y/10);}return o;});
  const trace=(path,idx,box)=>{
    let first=true;
    for(const i of idx){
      const a=arcs[i<0?~i:i],n=a.length/2;
      for(let j=0;j<n;j++){
        const k=(i<0?n-1-j:j)*2,x=a[k],y=a[k+1];
        first?path.moveTo(x,y):path.lineTo(x,y);first=false;
        if(box){box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y);}
      }
    }
    path.closePath();
  };
  SHAPES=PLACES.map(L=>{const g=GEO.places[L.id],path=new Path2D(),box=[1e4,1e4,0,0];g.g.forEach(r=>trace(path,r,box));return {id:L.id,path,box,c:g.c};});
  BLANK=GEO.blank.map(g=>{const p=new Path2D();g.forEach(r=>trace(p,r));return p;});
  BORDERS=new Path2D();
  GEO.borders.forEach(i=>{const a=arcs[i];BORDERS.moveTo(a[0],a[1]);for(let j=2;j<a.length;j+=2)BORDERS.lineTo(a[j],a[j+1]);});
}
const SHADE=["--m1","--m2","--m3","--m4","--m5"];
function drawMap(){
  if(!BORDERS) return;
  const cv=$("#map"),w=cv.clientWidth;if(!w)return;
  const dpr=Math.min(2,devicePixelRatio||1),W=Math.round(w*dpr),H=Math.round(W*600/960);
  if(cv.width!==W||cv.height!==H){cv.width=W;cv.height=H;}
  const c=cv.getContext("2d"),k=W/960,css=getComputedStyle(document.documentElement),col=n=>css.getPropertyValue(n).trim();
  const pal=SHADE.map(col),out=col("--out"),n=last.rank.size,px=W/w/k;      // px: one CSS pixel in map units
  c.setTransform(k,0,0,k,0,0);c.clearRect(0,0,960,600);
  c.lineJoin="round";c.lineWidth=.35;
  const fill=(p,f)=>{c.fillStyle=c.strokeStyle=f;c.fill(p);c.stroke(p);};
  BLANK.forEach(p=>fill(p,out));
  for(const s of SHAPES){
    const r=last.rank.get(s.id);
    /* Top fifth darkest, and so on down, among the places inside the limits */
    fill(s.path,r?pal[4-Math.min(4,Math.floor((r-1)/n*5))]:state.phase?out:pal[0]);
  }
  c.strokeStyle="#fff";c.lineWidth=.9;c.stroke(BORDERS);
  const top=last.res.slice(0,w<500?5:10);
  top.slice().reverse().forEach((r,i)=>{
    const [x,y]=GEO.places[r.L.id].c,rad=(w<500?8:10)*px;
    c.beginPath();c.arc(x,y,rad,0,7);c.fillStyle="#fff";c.fill();c.lineWidth=1.5*px;c.strokeStyle=col("--navy");c.stroke();
    c.fillStyle=col("--navy");c.font=`600 ${(w<500?10.5:12)*px}px 'Instrument Sans',Arial,sans-serif`;c.textAlign="center";c.textBaseline="middle";
    c.fillText(String(top.length-i),x,y+.5*px);
  });
  for(const id of [hover,openId]) if(id){const s=SHAPES.find(s=>s.id===id);if(s){c.strokeStyle="#e07b1a";c.lineWidth=2.5*px;c.stroke(s.path);}}
}
function wireMap(){
  const cv=$("#map"),tip=$("#mapTip");
  const at=e=>{
    const b=cv.getBoundingClientRect(),x=(e.clientX-b.left)/b.width*960,y=(e.clientY-b.top)/b.height*600,ctx=cv.getContext("2d");
    const rad=12/b.width*960;
    for(const r of last.res.slice(0,b.width<500?5:10)){const [cx,cy]=GEO.places[r.L.id].c;if(Math.hypot(cx-x,cy-y)<rad)return [r.L.id,b];}
    ctx.save();ctx.setTransform(1,0,0,1,0,0);
    const hit=SHAPES.find(s=>x>=s.box[0]&&x<=s.box[2]&&y>=s.box[1]&&y<=s.box[3]&&ctx.isPointInPath(s.path,x,y));
    ctx.restore();return [hit?hit.id:null,b];
  };
  cv.addEventListener("pointermove",e=>{
    if(e.pointerType==="touch"||!BORDERS)return;
    const [id,b]=at(e);
    if(id!==hover){hover=id;requestAnimationFrame(drawMap);}
    tip.hidden=!id;if(!id)return;
    const L=BY_ID.get(id),r=last.rank.get(id);
    tip.innerHTML=`<b>${esc(L.title)}</b>${esc(whereLine(L))}${!state.phase?"":r?`<br>Match ${Math.round(last.all.get(id).fit)} of 100`:"<br>Outside your limits"}`;
    const x=e.clientX-b.left,y=e.clientY-b.top;
    tip.style.left=(x>b.width/2?x-tip.offsetWidth-14:x+14)+"px";tip.style.top=Math.max(0,y-tip.offsetHeight/2)+"px";
  });
  cv.addEventListener("pointerleave",()=>{tip.hidden=true;if(hover){hover=null;drawMap();}});
  cv.addEventListener("click",e=>{if(!BORDERS)return;const [id]=at(e);if(id)openPlace(id);});
}

/* ---------- one place ---------- */
function openPlace(id){
  const L=BY_ID.get(id);if(!L)return;
  openId=id;tipOff();
  const r=last.all.get(id)||{L,econ:economics(L,state),scores:{},fit:0};
  const e=r.econ,a=L.a,s=state,rank=last.rank.get(id),on=active(),why=s.phase?outside(L):"";
  const {good,bad}=strengths(r);
  const line=(t,v,cls="")=>`<div class="${cls}"><dt>${t}</dt><dd>${v}</dd></div>`;
  const neg=v=>money(-Math.abs(v)),pos=v=>"+"+money(Math.abs(v));
  const fact=(t,v)=>`<div><dt>${t}</dt><dd>${v}</dd></div>`;
  const known=on.filter(f=>r.scores[f.k]!=null).sort((x,y)=>weightOf(y)-weightOf(x)||r.scores[y.k]-r.scores[x.k]);
  const unknown=on.filter(f=>r.scores[f.k]==null);
  const notes=L.caveats.map(c=>c==="county spans core and rural; values are an average over unlike places"
    ?"This county holds both city and open country, so its figures are averages of unlike places.":c[0].toUpperCase()+c.slice(1)+".");
  $("#sheet").innerHTML=`
  <div class="sheet-hd"><div><h2 id="sheet-name">${esc(L.title)}</h2><p>${esc(whereLine(L))}</p></div>
    <button type="button" class="x" data-close aria-label="Close"><svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>
  <div class="sheet-bd">
    ${why?`<p class="warnbox">This place is outside your limits because ${why}.</p>`:""}
    ${on.length&&s.phase?`<p class="lead"><b>${Math.round(r.fit)} of 100${rank?`, number ${n0(rank)} of ${n0(last.rank.size)}`:""}.</b>
      ${good.length?`Strong on ${esc(andList(good.map(lower)))}.`:"No standout strengths for what you asked."}
      ${bad.length?`<span class="bad">The trade-off is ${esc(andList(bad.map(lower)))}.</span>`:good.length?"Nothing you asked for is badly served.":""}</p>`
      :`<p class="lead">Answer the first question to see how this place fits you.</p>`}
    <div class="acts">${saveBtn(L)}<a class="btn-quiet" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(L.name+", "+STATES[L.st])}">See it on Google Maps</a></div>

    <h3>At a glance</h3>
    <dl class="facts">
      ${fact("Typical home",money(L.homeK*1000))}${fact("Typical rent",L.rent==null?"Not known":money(L.rent)+" a month")}
      ${fact("People",n0(L.pop))}${fact("Nearest big city",L.big[1]<8?esc(L.big[0]):`${esc(L.big[0])}, ${n0(L.big[1])} miles`)}
      ${fact("Summer afternoons",n0(L.sumHigh)+"\u00b0F")}${fact("Winter nights",n0(L.winLow)+"\u00b0F")}
      ${fact("Rain and snow",n0(L.precip)+" inches a year")}${fact("Ocean or bay",L.ocean<2?"On the coast":n0(L.ocean)+" miles")}
      ${fact("Tree cover nearby",n0(L.trees)+"%")}${fact("Rise of the land nearby",n0(L.relief)+" ft")}
      ${fact("Cost of living",L.rpp>101?`${n0(L.rpp-100)}% above U.S.`:L.rpp<99?`${n0(100-L.rpp)}% below U.S.`:"About U.S. average")}${fact("Local vote",L.lean==null?"Not known":leanWord(L.lean)[0].toUpperCase()+leanWord(L.lean).slice(1))}
    </dl>

    ${s.phase&&known.length?`<h3>Against what you asked for</h3>
    <ul class="bars">${known.map(f=>`<li class="${r.scores[f.k]<35?"low":""}"><p><span>${f.label}</span><span>${esc(f.say(L,e))}</span></p>
      <div class="track" role="img" aria-label="${Math.round(r.scores[f.k])} of 100"><i style="width:${Math.max(1,Math.round(r.scores[f.k]))}%"></i></div></li>`).join("")}</ul>
    ${unknown.length?`<p class="hint">No data here for ${esc(andList(unknown.map(lower)))}, so ${unknown.length>1?"they don't":"it doesn't"} count in this score.</p>`:""}`:""}

    <h3>The details</h3>
    <details class="more"><summary>Your money here <span class="${e.leftover<0?"bad":""}">${e.leftover<0?money(-e.leftover)+" short":money(e.leftover)+" left over"}</span></summary><div class="in">
      <p class="hint">A yearly estimate from the household and income you entered${s.phase?"":" (currently the starting figures)"}.</p>
      <dl class="ledger">
        ${e.retired?line("Social Security",money(s.ss))+line("Pension and savings",money(s.wd)):line(s.portable==="local"?"Income, adjusted for local pay":"Income",money(e.gross))}
        ${line("Federal income tax",neg(e.fedGross))}${e.childCredit?line("Child tax credit",pos(e.childCredit)):""}
        ${line("State income tax",neg(e.stateInc))}
        ${line(s.tenure==="own"?"Mortgage, property tax, insurance, upkeep":"Rent",neg(e.housing))}
        ${line(e.retired||s.portable==="remote"?"Driving to the nearest center weekly":`Driving to work, ${L.commute} min each way`,neg(e.driving))}
        ${s.dogs+s.cats?line("Pets",neg(e.pets)):""}${line("Sales tax",neg(e.salesTax))}${line("Food, health, everything else",neg(e.baseLiving))}
        ${Math.abs(e.pub.total)>200?line("Value of public services",(e.pub.total>0?pos:neg)(e.pub.total)):""}
        ${line(e.leftover<0?"Short":"Left over",money(Math.abs(e.leftover)),"tot")}
      </dl></div></details>
    <details class="more"><summary>State and local taxes <span>${e.netGov<0?money(-e.netGov)+" gain":money(e.netGov)+" a year"}</span></summary><div class="in">
      <p class="hint">What you'd pay, less services you would otherwise buy yourself.</p>
      <dl class="ledger">
        ${line(`State income tax, top rate ${a.stateTax}%`,neg(e.stateInc))}${s.tenure==="own"?line(`Property tax at ${a.propTax.toFixed(2)}%`,neg(e.propTax)):""}${line(`Sales tax at ${a.salesTax.toFixed(1)}%`,neg(e.salesTax))}
        ${e.pub.prek>100?line(`Public pre-K, ${a.preK}% of 4-year-olds`,pos(e.pub.prek)):""}
        ${Math.abs(e.pub.college)>100?line("In-state tuition against U.S. average",(e.pub.college>0?pos:neg)(e.pub.college)):""}
        ${e.pub.health>100?line("Health coverage support",pos(e.pub.health)):""}${e.pub.transit>100?line("Getting by with one car fewer",pos(e.pub.transit)):""}
        ${e.pub.leave>100?line("Paid family leave",pos(e.pub.leave)):""}${e.pub.senior>100?line("Senior property tax relief",pos(e.pub.senior)):""}
        ${line(e.netGov<0?"Net gain":"Net cost",money(Math.abs(e.netGov)),"tot")}
      </dl>${e.retired?`<p class="hint">${RETIRE_NOTE[a.retireCode]}.</p>`:""}</div></details>
    <details class="more"><summary>Disaster risk <span>${L.hazard==null?"Not known":n0(L.hazard)+" of 100"}</span></summary><div class="in">
      ${L.hazard==null?`<p class="hint">FEMA has no rating for this county.</p>`:`<p class="hint">FEMA's ratings, compared with other counties. Home insurance is estimated at ${money(e.insurance)} a year.</p>
      <ul class="bars">${Object.entries(L.hz).map(([n,v])=>v==null?`<li><p><span>${n}</span><span>Not rated here</span></p></li>`:`<li class="${v>=70?"low":""}"><p><span>${n}</span><span>${n0(v)} of 100</span></p><div class="track"><i style="width:${Math.max(1,Math.round(v))}%"></i></div></li>`).join("")}</ul>`}</div></details>
    ${notes.length?`<details class="more"><summary>Notes on this county's data</summary><div class="in"><ul>${notes.map(c=>`<li>${esc(c)}</li>`).join("")}</ul></div></details>`:""}
  </div>`;
  const d=$("#sheet");if(!d.open)d.showModal();d.scrollTop=0;drawMap();
}
const tipOff=()=>{$("#mapTip").hidden=true;hover=null;};

/* ---------- saved places ---------- */
function toggleSave(id){
  saved=saved.includes(id)?saved.filter(x=>x!==id):[...saved,id];
  try{localStorage.setItem("whereto-saved",JSON.stringify(saved));}catch(e){}
  updateSaved();
  if($("#compare").open) saved.length?openCompare():$("#compare").close();
}
function updateSaved(){
  $("#savedCount").textContent=saved.length;
  $$("[data-save]").forEach(b=>{const on=saved.includes(b.dataset.save),t=BY_ID.get(b.dataset.save).title;b.setAttribute("aria-pressed",String(on));b.textContent=on?"Saved":"Save";b.setAttribute("aria-label",`${on?"Remove":"Save"} ${t}`);});
}
function openCompare(){
  const rs=saved.map(id=>last.all.get(id)||(BY_ID.has(id)?{L:BY_ID.get(id),econ:economics(BY_ID.get(id),state),scores:{},fit:null}:null)).filter(Boolean);
  const row=(t,f)=>`<tr><th scope="row">${t}</th>${rs.map(r=>`<td>${f(r.L,r)}</td>`).join("")}</tr>`;
  $("#compare").innerHTML=`<div class="compare-hd"><h2 id="compare-name">Saved places</h2>
    <button type="button" class="x" data-close aria-label="Close"><svg width="16" height="16" viewBox="0 0 14 14" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>
  <div class="compare-bd">${!rs.length?`<p>Nothing saved yet. Press Save on any place, and it will line up here beside the others.</p>`:`
    <div class="scroll" tabindex="0" role="region" aria-label="Comparison table"><table class="ctable"><thead><tr><td></td>${rs.map(r=>`<th scope="col"><button type="button" class="link open" data-open="${r.L.id}">${esc(r.L.title)}</button></th>`).join("")}</tr></thead><tbody>
    ${state.phase?row("Match",(L,r)=>`${Math.round(r.fit)} of 100`):""}
    ${row("Kind of place",L=>KIND[L.kind])}${row("Nearest big city",L=>L.big[1]<8?esc(L.big[0]):`${esc(L.big[0])}, ${n0(L.big[1])} mi`)}
    ${row("Typical home",L=>money(L.homeK*1000))}${row("Typical rent",L=>L.rent==null?"Not known":money(L.rent))}
    ${row("Left over a year",(L,r)=>money(r.econ.leftover))}
    ${row("Summer, winter",L=>`${n0(L.sumHigh)}\u00b0, ${n0(L.winLow)}\u00b0`)}${row("Ocean or bay",L=>L.ocean<2?"On the coast":n0(L.ocean)+" mi")}
    ${row("Rise of the land",L=>n0(L.relief)+" ft")}${row("Tree cover",L=>n0(L.trees)+"%")}
    ${row("School spending",L=>L.pupil==null?"Not known":money(L.pupil)+" per pupil")}
    ${row("Disaster risk",L=>L.hazard==null?"Not known":n0(L.hazard)+" of 100")}${row("People",L=>n0(L.pop))}
    ${row("",L=>`<button type="button" class="link" data-save="${L.id}">Remove</button>`).replace('<th scope="row"></th>',"<td></td>")}
    </tbody></table></div>`}</div>`;
  const d=$("#compare");if(!d.open)d.showModal();
}

/* ---------- remembering and sharing ----------
   Answers are kept for this tab only, so a reload doesn't lose them and
   closing the tab clears them. Saved places stay on the device. A shared link
   keeps everything after the # sign, which browsers don't send to servers, and
   leaves out income, pension and politics because a link gets passed around. */
const PRIVATE=["income","ss","wd","politics"];
function store(){try{sessionStorage.setItem("whereto-answers",JSON.stringify(state));}catch(e){}}
function accept(o){
  const d=fresh(),t=(k,ok)=>{if(o&&ok(o[k]))d[k]=o[k];};
  const numIn=(lo,hi)=>v=>typeof v==="number"&&v>=lo&&v<=hi;
  t("phase",v=>Object.hasOwn(PHASES,v));
  if(!d.phase) return d;
  if(o.weights&&typeof o.weights==="object") for(const f of FACTORS) if([2,5].includes(o.weights[f.k])) d.weights[f.k]=o.weights[f.k];
  t("sumTarget",numIn(65,110));t("winTarget",numIn(-10,60));t("politics",v=>[-2,-1,0,1,2].includes(v));
  for(const k of ["income","ss","wd"])t(k,numIn(0,1e8));
  t("adults",numIn(1,6));for(const k of ["kids","dogs","cats"])t(k,numIn(0,8));
  t("tenure",v=>v==="own"||v==="rent");t("portable",v=>v==="remote"||v==="local");
  if(Array.isArray(o.kinds)) d.kinds=Object.keys(KIND).filter(k=>o.kinds.includes(k));
  d.allrings=o.allrings===true;
  for(const k of ["maxhome","maxrent","maxbig"])t(k,v=>[...$("#"+k).options].some(x=>x.value===String(v)));
  t("area",v=>v==="all"||Object.hasOwn(REGIONS,v)||Object.hasOwn(STATES,v));
  return d;
}
function restore(){
  const read=f=>{try{return JSON.parse(f());}catch(e){return null;}};
  const own=read(()=>sessionStorage.getItem("whereto-answers"));
  const link=location.hash.startsWith("#a=")?read(()=>decodeURIComponent(location.hash.slice(3))):null;
  state=accept(link||own);
  if(link) history.replaceState(null,"",location.pathname+location.search);
  const sv=read(()=>localStorage.getItem("whereto-saved"));
  saved=(Array.isArray(sv)?sv:[]).filter(id=>BY_ID.has(id));
}
async function share(){
  const o={...state};PRIVATE.forEach(k=>delete o[k]);
  const url=location.origin+location.pathname+"#a="+encodeURIComponent(JSON.stringify(o)),b=$("#share");
  try{await navigator.clipboard.writeText(url);b.textContent="Copied, without your income or politics";}
  catch(e){prompt("Copy this link. It leaves out your income and politics.",url);}
  setTimeout(()=>{b.textContent="Copy link to these answers";},4000);
}

/* ---------- sources ---------- */
/* Which pipeline stage each source feeds, so a stage that failed can be shown
   as failed against the source that failed with it. Kept here rather than in
   the data because it is an editorial mapping, and a wrong entry costs a label
   rather than a number. */
const SOURCE_STAGE=[
  [/crime data explorer|fbi/i,        "crime"],
  [/election data and science|medsl/i,"politics"],
  [/common core of data|nces/i,       "schools"],
  [/fair market rents|hud/i,          "housing"],
  [/national risk index|fema/i,       "hazard"],
  [/climate normals|noaa/i,           "climate"],
  [/air quality|epa/i,                "air"],
  [/shortage areas|hrsa/i,            "health"],
  [/unemployment|bls/i,               "labour"],
  [/price parities|bea/i,             "rpp"],
  [/zillow/i,                         "housing"],
];

function renderSources(){
  const row=(s,st)=>`<tr><td>${esc(s.name)}</td><td>${esc(s.cadence||"")}</td><td>${esc(s.license||"")}</td><td>${st}</td></tr>`;
  $("#srcbody").innerHTML=META.sources.map(s=>{
    const hit=SOURCE_STAGE.find(([re])=>re.test(s.name||"")),stage=hit&&hit[1];
    const own=META.degraded.has(s.key);
    /* Housing has two independent sources, so one failing shouldn't mark both. */
    const down=stage&&META.failures[stage]&&(stage!=="housing"||own);
    return row(s,down?"No data":own?esc(s.fallback_note||"Using a fallback"):"Used");
  }).join("")+GEO.sources.map(s=>row(s,"Used")).join("");
}

/* ---------- boot ---------- */
async function getJson(url){
  const r=await fetch(url,{cache:"no-cache"});
  if(!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.json();
}
async function boot(){
  buildForm();wire();syncForm();
  try{
    const [d,g]=await Promise.all([getJson("data/places.json"),getJson("data/geography.json")]);
    if(d.contract_version!==CONTRACT_VERSION||g.version!==1) throw new Error("the page and its data are different versions");
    GEO=g;
    META={built:d.built_at,sources:d.sources||[],failures:d.stage_failures||{},degraded:new Set(d.degraded_sources||[])};
    PLACES=d.places.filter(p=>STATES[p.state]&&g.places[p.fips]).map(p=>placeFrom(p,g.places[p.fips]));
    if(!PLACES.length) throw new Error("the data file is empty");
  }catch(err){
    PLACES=[];
    $("#headline").textContent="The place data didn't load";
    $("#rcount").textContent=`Check your connection and reload the page. (${err.message})`;
    return;
  }
  BY_ID=new Map(PLACES.map(L=>[L.id,L]));
  computeFixed();buildMap();renderSources();restore();
  const when=META.built?new Date(META.built).toLocaleDateString("en-US",{year:"numeric",month:"long",day:"numeric",timeZone:"UTC"}):"an unknown date";
  $("#vintage").textContent=`${PLACES.length.toLocaleString("en-US")} counties, data gathered ${when}.`;
  render();
  if(document.fonts) document.fonts.ready.then(drawMap);
}
boot();
