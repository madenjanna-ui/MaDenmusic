// MD·music — Telegram release notifications and inline audio sharing.
// Install in a SEPARATE, private spreadsheet. Never put the bot token in this file.
const MD_BOT = "MDmusicapp_bot";
const MD_CHANNEL = "@MaDenMusica";
const MD_SITE = "https://madenjanna-ui.github.io/MaDenmusic/";
const MD_TABS = {
  subscribers: ["Подписчики", ["chat_id","active","updated_at"]],
  releases: ["Релизы", ["track_id","recorded_at"]],
  delivery: ["Доставка", ["key","track_id","target","text","status","attempts","next_at","note"]]
};
const MD_TRIGGER = "checkNotifications";

function mdProps(){ return PropertiesService.getScriptProperties(); }
function mdApi(method, payload){
  const token = mdProps().getProperty("TELEGRAM_BOT_TOKEN");
  if(!token) throw new Error("Укажите TELEGRAM_BOT_TOKEN в свойствах скрипта.");
  let res;
  try {
    res = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method:"post",contentType:"application/json",payload:JSON.stringify(payload || {}),
      muteHttpExceptions:true
    });
  } catch(e) {
    // Underlying transport errors can include the token-bearing URL.
    throw new Error("Не удалось соединиться с Telegram (" + method + ").");
  }
  let data;
  try { data = JSON.parse(res.getContentText()); } catch(e) { data = {}; }
  return {ok:data.ok === true,result:data.result,code:Number(data.error_code || res.getResponseCode()),retryAfter:Number(data.parameters && data.parameters.retry_after || 0)};
}
function mdRequire(method,payload){
  const r = mdApi(method,payload);
  if(!r.ok) throw new Error("Telegram: " + method + " (" + r.code + ")");
  return r.result;
}
function mdCatalog(){
  const response = UrlFetchApp.fetch(MD_SITE + "songs.js?notifications=" + Date.now(),{muteHttpExceptions:true});
  if(response.getResponseCode() !== 200) throw new Error("Опубликованный каталог пока недоступен.");
  const m = response.getContentText().match(/const songs\s*=\s*(\[[\s\S]*?\])\s*;/);
  if(!m) throw new Error("Формат songs.js изменился.");
  const songs = JSON.parse(m[1]);
  const tracks = songs.filter(s => Number.isSafeInteger(s.id) && s.id > 0 && s.available !== false && typeof s.audio === "string" && s.audio && typeof s.title === "string");
  if(!tracks.length || new Set(tracks.map(s=>s.id)).size !== tracks.length) throw new Error("Некорректный или пустой каталог.");
  return tracks;
}
function mdSheet(book, type){
  const [name,headers] = MD_TABS[type];
  let sheet = book.getSheetByName(name);
  if(!sheet) sheet = book.insertSheet(name);
  if(sheet.getLastRow() === 0){
    sheet.getRange(1,1,1,headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    if(type === "subscribers") sheet.getRange("A:A").setNumberFormat("@");
    if(type === "delivery") {sheet.getRange("A:A").setNumberFormat("@"); sheet.getRange("C:C").setNumberFormat("@");}
  } else if(sheet.getRange(1,1,1,headers.length).getValues()[0].join("|") !== headers.join("|")) {
    throw new Error("Лист " + name + " уже содержит другую структуру. Используйте отдельную таблицу.");
  }
  return sheet;
}
function mdRows(sheet){ return sheet.getLastRow() > 1 ? sheet.getRange(2,1,sheet.getLastRow()-1,sheet.getLastColumn()).getValues() : []; }
function mdBook(){
  const id = mdProps().getProperty("MD_NOTIFICATION_SHEET");
  if(!id) throw new Error("Сначала выполните setupNotifications.");
  return SpreadsheetApp.openById(id);
}
function setupNotifications(){
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try{
    const p = mdProps();
    const book = SpreadsheetApp.getActiveSpreadsheet();
    if(!book) throw new Error("Откройте Apps Script из новой Google Таблицы.");
    const me = mdRequire("getMe",{});
    if(String(me.username).toLowerCase() !== MD_BOT.toLowerCase()) throw new Error("Токен относится к другому боту.");
    const webhook = mdRequire("getWebhookInfo",{});
    if(webhook.url && !mdOwnWebhook(webhook.url)) throw new Error("У бота уже настроен чужой webhook. Не отключаю его автоматически.");
    const member = mdRequire("getChatMember",{chat_id:MD_CHANNEL,user_id:me.id});
    if(member.status !== "administrator" && member.status !== "creator") throw new Error("Добавьте бота администратором канала.");
    if(member.status === "administrator" && !member.can_post_messages) throw new Error("Выдайте боту право публиковать сообщения.");
    mdSheet(book,"subscribers"); const releases = mdSheet(book,"releases"); mdSheet(book,"delivery");
    if(!p.getProperty("MD_NOTIFICATION_BASELINE")){
      const existing = new Set(mdRows(releases).map(row=>String(row[0])));
      const rows = mdCatalog().filter(s=>!existing.has(String(s.id))).map(s=>[s.id,new Date()]);
      if(rows.length) releases.getRange(releases.getLastRow()+1,1,rows.length,2).setValues(rows);
      p.setProperty("MD_NOTIFICATION_BASELINE","1");
    }
    p.setProperty("MD_NOTIFICATION_SHEET",book.getId());
    mdRequire("setMyCommands",{commands:[
      {command:"start",description:"Открыть MD·music"},
      {command:"subscribe",description:"Подписаться на новые песни"},
      {command:"stop",description:"Отключить уведомления"}
    ]});
    if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()===MD_TRIGGER))
      ScriptApp.newTrigger(MD_TRIGGER).timeBased().everyMinutes(5).create();
  } finally { lock.releaseLock(); }
}
function mdSetSubscriber(sheet, id, active){
  const rows = mdRows(sheet), index = rows.findIndex(r=>String(r[0])===id);
  if(index >= 0) sheet.getRange(index+2,2,1,2).setValues([[active,new Date()]]);
  else sheet.appendRow([id,active,new Date()]);
}
function mdHandleMessage(update,subscribers){
    const m=update.message;
    if(m && m.chat && m.chat.type==="private" && typeof m.text==="string"){
      const id=String(m.chat.id);
      let reply="";
      if(/^\/(?:subscribe)(?:@\w+)?\s*$/i.test(m.text) || /^\/start(?:@\w+)?\s+subscribe\s*$/i.test(m.text)){
        mdSetSubscriber(subscribers,id,true);
        reply="🎵 Вы подписались на новые песни MD·music. Отключить уведомления: /stop.";
      } else if(/^\/(?:stop|unsubscribe)(?:@\w+)?\s*$/i.test(m.text)){
        mdSetSubscriber(subscribers,id,false);
        reply="Уведомления отключены. Вернуться: /subscribe.";
      } else if(/^\/start(?:@\w+)?(?:\s|$)/i.test(m.text)){
        reply="Добро пожаловать в MD·music!\n/subscribe — получать уведомления о новых песнях\n/stop — отказаться от уведомлений.";
      }
      if(reply){
        // The subscription is saved even if Telegram cannot deliver the confirmation.
        try { mdApi("sendMessage",{chat_id:id,text:reply,reply_markup:{inline_keyboard:[[{text:"🎧 Открыть MD·music",url:"https://t.me/"+MD_BOT+"?startapp"}]]}}); } catch(e) {}
      }
    }
}
function mdPoll(subscribers){
  const p=mdProps();
  const updates=mdRequire("getUpdates",{offset:Number(p.getProperty("MD_UPDATE_OFFSET")||0),limit:100,timeout:0,allowed_updates:["message"]});
  for(const update of updates){
    mdHandleMessage(update,subscribers);
    p.setProperty("MD_UPDATE_OFFSET",String(update.update_id+1));
  }
  return updates.length<100;
}
function mdEnqueue(book){
  const releases=mdSheet(book,"releases"), deliveries=mdSheet(book,"delivery"), subscribers=mdSheet(book,"subscribers");
  const known=new Set(mdRows(releases).map(r=>String(r[0]))), existing=new Set(mdRows(deliveries).map(r=>String(r[0])));
  const targets=[MD_CHANNEL,...mdRows(subscribers).filter(r=>r[1]===true).map(r=>String(r[0]))];
  const tracks=mdCatalog().filter(s=>!known.has(String(s.id)));
  for(const s of tracks){
    const text=["🎵 Новый релиз MD·music","",s.title,s.album ? "Альбом: "+s.album : "",s.style ? s.style : ""].filter((v,i)=>v||i===1).join("\n");
    const batch=[];
    for(const target of targets){
      const key=s.id+":"+target;
      if(!existing.has(key)){
        batch.push([key,s.id,target,text,"pending",0,0,""]);
        existing.add(key);
      }
    }
    if(batch.length) deliveries.getRange(deliveries.getLastRow()+1,1,batch.length,8).setValues(batch);
    releases.appendRow([s.id,new Date()]);
  }
}
function mdDeliver(book){
  const deliveries=mdSheet(book,"delivery"), subscribers=mdSheet(book,"subscribers");
  const active=new Set(mdRows(subscribers).filter(r=>r[1]===true).map(r=>String(r[0])));
  const rows=mdRows(deliveries); let count=0;
  for(let i=0;i<rows.length && count<24;i++){
    const row=rows[i]; const [key,track,targetRaw,text,status,attempts,nextAt]=row, target=String(targetRaw);
    if(status!=="pending" || Number(nextAt)>Date.now()) continue;
    const update=(state,n,due,note)=>deliveries.getRange(i+2,5,1,4).setValues([[state,n,due,note]]);
    if(target!==MD_CHANNEL && !active.has(target)){update("skipped",attempts,0,"Отписался");continue;}
    count++;
    // Mark before sending: if the process is interrupted, inspect rather than silently duplicate.
    update("sending",Number(attempts)+1,0,"");
    SpreadsheetApp.flush();
    let result;
    try {
      result=mdApi("sendMessage",{chat_id:target,text:String(text),reply_markup:{inline_keyboard:[
        [{text:"▶ Слушать в MD·music",url:"https://t.me/"+MD_BOT+"?startapp=track_"+track}],
        [{text:"Открыть на сайте",url:MD_SITE+"#track="+track}]
      ]}});
    } catch(e) {
      update("review",Number(attempts)+1,0,"Неясный результат отправки");continue;
    }
    const n=Number(attempts)+1;
    if(result.ok) update("sent",n,0,"");
    else if(result.code===403 && target!==MD_CHANNEL){
      mdSetSubscriber(subscribers,target,false); active.delete(target); update("skipped",n,0,"Бот заблокирован");
    } else if((result.code===429 || result.code>=500) && n<6){
      update("pending",n,Date.now()+Math.max(300, result.retryAfter,60*Math.pow(2,n))*1000,"Telegram "+result.code);
      if(result.code===429) break;
    } else update("error",n,0,"Telegram "+result.code);
    Utilities.sleep(80);
  }
}
function checkNotifications(){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000)) return;
  try{
    const book=mdBook();
    if(mdProps().getProperty("MD_UPDATE_MODE")!=="webhook" && !mdPoll(mdSheet(book,"subscribers"))) return; // drain pending opt-outs first
    mdEnqueue(book);
    mdDeliver(book);
  } finally {lock.releaseLock();}
}

/* Inline audio: public catalog only. No user/query history is recorded. */
function mdSearchWords(value){
  return String(value||"").normalize("NFC").toLowerCase().replace(/ё/g,"е").replace(/[^\p{L}\p{N}]+/gu," ").trim();
}
function mdInlineCatalog(){
  const cache=CacheService.getScriptCache();
  const key="md-inline-catalog-v1";
  try { const saved=cache.get(key); if(saved) return JSON.parse(saved); } catch(e) {}
  const tracks=mdCatalog().filter(s=>/^songs\/[^/]+\.mp3$/i.test(s.audio)).map(s=>({id:s.id,title:s.title,artist:s.artist||"MaDen",album:s.album||"",audio:s.audio,release:s.release||"",style:s.style||""}));
  try {cache.put(key,JSON.stringify(tracks),90);} catch(e) {}
  return tracks;
}
function mdInlineResults(query,offset,tracks){
  const words=mdSearchWords(query).split(" ").filter(Boolean);
  const filtered=tracks.filter(s=>{
    const hay=mdSearchWords([s.title,s.artist,s.album,s.style].join(" "));
    return words.every(w=>hay.includes(w));
  }).sort((a,b)=>{
    const q=words.join(" ");
    const rank=s=>!q?0:mdSearchWords(s.title)===q?3:mdSearchWords(s.title).startsWith(q)?2:mdSearchWords(s.title).includes(q)?1:0;
    return rank(b)-rank(a)||String(b.release).localeCompare(String(a.release))||b.id-a.id;
  });
  const from=/^\d{1,5}$/.test(String(offset||""))?Number(offset):0;
  const results=filtered.slice(from,from+25).map(s=>({
    type:"audio",id:"track_"+s.id,audio_url:MD_SITE+s.audio.split("/").map(encodeURIComponent).join("/"),
    title:s.title,performer:s.artist,caption:s.album? "Альбом: "+s.album : "MD·music",
    reply_markup:{inline_keyboard:[[{text:"🎧 Открыть в MD·music",url:"https://t.me/"+MD_BOT+"?startapp=track_"+s.id}]]}
  }));
  return {results,next_offset:from+25<filtered.length?String(from+25):""};
}
function mdAnswerInline(q){
  let answer;
  try { answer=mdInlineResults(q.query,q.offset,mdInlineCatalog()); }
  catch(e){ answer={results:[],next_offset:""}; }
  mdApi("answerInlineQuery",{inline_query_id:q.id,results:answer.results,next_offset:answer.next_offset,cache_time:answer.results.length?15:0,is_personal:false});
}
function mdOwnWebhook(url){
  const key=mdProps().getProperty("MD_WEBHOOK_KEY");
  return !!key && String(url||"").endsWith("?mdkey="+encodeURIComponent(key));
}
function doGet(){return HtmlService.createHtmlOutput("MDmusic-inline-v1");}
function doPost(e){
  const ok=()=>HtmlService.createHtmlOutput("OK");
  const key=mdProps().getProperty("MD_WEBHOOK_KEY");
  if(!key || !e || !e.parameter || e.parameter.mdkey!==key || !e.postData) return ok();
  let update;
  try{update=JSON.parse(e.postData.contents);}catch(err){return ok();}
  if(!update || !Number.isSafeInteger(update.update_id)) return ok();
  if(update.inline_query && typeof update.inline_query.id==="string"){
    mdAnswerInline(update.inline_query);
    return ok();
  }
  if(update.message && update.message.chat && update.message.chat.type==="private"){
    const lock=LockService.getScriptLock(); lock.waitLock(15000);
    try{
      const cache=CacheService.getScriptCache(), cacheKey="md-webhook-msg-"+update.update_id;
      if(!cache.get(cacheKey)){
        mdHandleMessage(update,mdSheet(mdBook(),"subscribers"));
        cache.put(cacheKey,"1",21600);
      }
    }finally{lock.releaseLock();}
  }
  return ok();
}
function setupInlineWebhook(){
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try{
    const p=mdProps();
    mdBook(); // existing notifications sheet must be configured first
    const me=mdRequire("getMe",{});
    if(String(me.username).toLowerCase()!==MD_BOT.toLowerCase()) throw new Error("Токен относится к другому боту.");
    if(!me.supports_inline_queries) throw new Error("Сначала включите /setinline у @BotFather.");
    const service=ScriptApp.getService().getUrl();
    if(!service || !/\/exec$/.test(service)) throw new Error("Сначала разверните веб-приложение (доступ: Все).");
    const probe=UrlFetchApp.fetch(service,{muteHttpExceptions:true,followRedirects:true});
    if(probe.getResponseCode()!==200 || !probe.getContentText().includes("MDmusic-inline-v1")) throw new Error("Опубликуйте новую версию веб-приложения с доступом для всех.");
    const info=mdRequire("getWebhookInfo",{});
    if(info.url && !mdOwnWebhook(info.url)) throw new Error("У бота уже настроен другой webhook. Не заменяю его.");
    if(!info.url){
      const sheet=mdSheet(mdBook(),"subscribers");
      if(!mdPoll(sheet)) throw new Error("Есть очередь входящих сообщений. Повторите запуск после её обработки.");
    }
    let key=p.getProperty("MD_WEBHOOK_KEY");
    if(!key){key=Utilities.getUuid().replace(/-/g,"")+Utilities.getUuid().replace(/-/g,"");p.setProperty("MD_WEBHOOK_KEY",key);}
    // Pause polling before switching; if Telegram returns an uncertain error, rerun setup or rollback.
    p.setProperty("MD_UPDATE_MODE","webhook");
    mdRequire("setWebhook",{url:service+"?mdkey="+encodeURIComponent(key),allowed_updates:["message","inline_query"],drop_pending_updates:false,max_connections:1});
    Logger.log("Inline-режим настроен. Проверьте @"+MD_BOT+" в любом чате.");
  }finally{lock.releaseLock();}
}
function checkInlineStatus(){
  const r=mdRequire("getWebhookInfo",{});
  const me=mdRequire("getMe",{});
  Logger.log(JSON.stringify({inlineEnabled:me.supports_inline_queries===true,webhookConfigured:!!r.url,ownWebhook:mdOwnWebhook(r.url),pendingUpdates:r.pending_update_count||0,lastError:r.last_error_date?String(r.last_error_message||"").replace(/https?:\/\/\S+/g,"[url]"):""}));
}
function disableInlineWebhook(){
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try{
    const r=mdRequire("getWebhookInfo",{});
    if(r.url&&!mdOwnWebhook(r.url)) throw new Error("Не отключаю чужой webhook.");
    if(r.url) mdRequire("deleteWebhook",{drop_pending_updates:false});
    mdProps().deleteProperty("MD_UPDATE_MODE");
    mdProps().deleteProperty("MD_UPDATE_OFFSET");
    Logger.log("Возвращён режим опроса уведомлений.");
  }finally{lock.releaseLock();}
}
