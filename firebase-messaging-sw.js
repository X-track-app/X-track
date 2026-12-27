// Visar notiserna när appen är stängd
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
  let d={};try{d=e.data.json().data||{}}catch{}
  e.waitUntil(self.registration.showNotification(d.title||'X-track',{body:d.body||'Dags att titta på dina prov.',icon:'icon-192.png',tag:d.tag}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window'}).then(c=>c.length?c[0].focus():self.clients.openWindow('./')));
});
