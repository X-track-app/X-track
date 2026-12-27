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
const dagenFöre=d=>new Date(Date.parse(d+'T12:00:00Z')-864e5).toISOString().slice(0,10);

export function attSkicka(prov,nu,tz){
  const ut=[];
  for(const [id,e] of prov){
    if(!/^\d{4}-\d\d-\d\d$/.test(e.date||''))continue;
    const ord=(e.kind?e.kind==='diagnos':/diagnos/i.test(`${e.subject} ${e.topic}`))?'Diagnos':'Prov';
    const lägg=(key,när,title,body)=>{if(när<=nu&&nu-när<GAMMAL)ut.push({key,title,body,tag:key})};
    lägg(`e-${id}-${e.date}`,tid(dagenFöre(e.date),'18:00',tz),`${ord} imorgon`,`${e.subject}${e.time?' kl. '+e.time:''}`);
    for(const s of e.sessions||[]){
      if(s.done||!/^\d{4}-\d\d-\d\d$/.test(s.date||''))continue;
      const kl=s.time||'17:00';
      lägg(`s-${s.id}-${s.date}-${kl}`,tid(s.date,kl,tz),`Dags att plugga ${e.subject}`,s.what||`Piko väntar. ${s.min||45} minuter.`);
    }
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
