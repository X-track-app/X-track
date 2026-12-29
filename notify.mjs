// Körs av GitHub Actions. Loggen är offentlig: skriv aldrig ut namn, prov eller id.
import {initializeApp,cert} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {getMessaging} from 'firebase-admin/messaging';

const GAMMAL=3*36e5; // skicka inte notiser som är mer än 3 timmar försenade

// Lokal tid i en tidszon, till exempel 2027-01-14 18:00 i Europe/Stockholm, som millisekunder
export function tid(datum,klocka,tz){
  const gissning=Date.parse(`${datum}T${klocka}:00Z`);
  const f=new Intl.DateTimeFormat('sv-SE',{timeZone:tz,dateStyle:'short',timeStyle:'medium'});
  const skillnad=t=>Date.parse(f.format(t).replace(' ','T')+'Z')-t;
  return gissning-skillnad(gissning-skillnad(gissning));
}
const DYGN=864e5,TIMME=36e5;
const plusDagar=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*DYGN).toISOString().slice(0,10);
const datumOk=d=>/^\d{4}-\d\d-\d\d$/.test(d||'');
const TYST=4; // dagar utan avbockat pass innan Piko blir ledsen

export function attSkicka(prov,nu,tz){
  const ut=[],idag=new Intl.DateTimeFormat('sv-SE',{timeZone:tz,dateStyle:'short'}).format(nu);
  const lägg=(key,när,title,body,max=GAMMAL)=>{if(när<=nu&&nu-när<max)ut.push({key,title,body,tag:key})};
  let senast=0;const missade=[];
  for(const [id,e] of prov){
    if(!datumOk(e.date))continue;
    const ord=(e.kind?e.kind==='diagnos':/diagnos/i.test(`${e.subject} ${e.topic}`))?'Diagnos':'Prov';
    // 1. Morgonen dagen före provet
    lägg(`m-${id}-${e.date}`,tid(plusDagar(e.date,-1),'07:00',tz),`${ord} imorgon: ${e.subject}`,e.time?`Börjar kl. ${e.time}. Ta en lugn repetition idag.`:'Ta en lugn repetition idag.');
    for(const s of e.sessions||[]){
      if(!datumOk(s.date))continue;
      const kl=s.time||'17:00',start=tid(s.date,kl,tz);
      if(s.done){senast=Math.max(senast,Number(new Date(s.doneAt||start))||0);continue}
      if(s.date<idag&&e.date>=idag)missade.push(start);
      // 2. En timme före passet. Skickas inte om det redan gått en timme sedan start.
      lägg(`s-${s.id}-${s.date}-${kl}`,start-TIMME,nu<start?`Pluggpass snart: ${e.subject}`:`Dags för pluggpass: ${e.subject}`,`${nu<start?'Det börjar':'Det började'} kl. ${kl}.${s.what?' '+s.what:''}`,2*TIMME);
    }
  }
  // 3. Ledsen Piko: missade pass och inget avbockat på flera dagar. En gång per tyst period, kl. 16.
  const efter=missade.filter(t=>t>senast);
  if(efter.length){
    const sedan=senast||Math.min(...efter);
    if(nu-sedan>=TYST*DYGN)lägg(`p-${sedan}`,tid(idag,'16:00',tz),'Piko är ledsen 🥺','Ni har inte pluggat ihop på ett tag. Ett kort pass räcker för att göra Piko glad.');
  }
  return ut;
}

async function main(){
  initializeApp({credential:cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))});
  const db=getFirestore(),push=getMessaging(),nu=Date.now();
  const enheter=await db.collectionGroup('devices').get();
  const perPerson=new Map();
  for(const d of enheter.docs){const u=d.ref.parent.parent;if(!perPerson.has(u.path))perPerson.set(u.path,{u,list:[]});perPerson.get(u.path).list.push(d)}
  let antal=0,misslyckade=0;
  for(const {u,list} of perPerson.values()){
    try{
      const tz=list[0].data().tz||'Europe/Stockholm';
      const items=await u.collection('items').get();
      const nya=attSkicka(items.docs.filter(d=>d.id!=='settings').map(d=>[d.id,d.data()]),nu,tz);
      if(!nya.length)continue;
      const minne=u.collection('meta').doc('sent'),sänt=(await minne.get()).data()||{};
      for(const n of nya){
        if(sänt[n.key])continue;
        let gick=false;
        for(const d of list){
          try{await push.send({token:d.data().token,data:{title:n.title,body:n.body,tag:n.tag},webpush:{headers:{Urgency:'high',TTL:'10800'}}});gick=true}
          catch(e){if(e.code==='messaging/registration-token-not-registered')await d.ref.delete();else misslyckade++}
        }
        if(gick){sänt[n.key]=nu;antal++}
      }
      for(const k in sänt)if(nu-sänt[k]>30*864e5)delete sänt[k];
      await minne.set(sänt);
    }catch{misslyckade++}
  }
  console.log(`Skickade ${antal} notiser, ${misslyckade} fel.`);
}
if(process.env.FIREBASE_SERVICE_ACCOUNT)main().catch(()=>{console.error('Körningen misslyckades. Kontrollera hemligheten FIREBASE_SERVICE_ACCOUNT.');process.exit(1)});
