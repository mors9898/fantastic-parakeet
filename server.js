'use strict';
// MORS GUESS server: بدون مكتبات خارجية (Node 18+ فقط)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=+process.env.PORT||3000,PUB=path.join(__dirname,'public');
const DATA=process.env.DATA_DIR||path.join(__dirname,'data'),IMG=path.join(DATA,'images'),DBF=path.join(DATA,'db.json');
const PASS=process.env.ADMIN_PASSWORD||'',SECRET=process.env.SESSION_SECRET||crypto.randomBytes(32).toString('hex');
const WP=process.env.WIKIPEDIA_BASE||'https://en.wikipedia.org',WD=process.env.WIKIDATA_BASE||'https://www.wikidata.org',CM=process.env.COMMONS_BASE||'https://commons.wikimedia.org';
const UA='MorsGuess/1.0 ('+(process.env.CONTACT_EMAIL||'set CONTACT_EMAIL env')+')';
fs.mkdirSync(IMG,{recursive:true});
let db;try{db=JSON.parse(fs.readFileSync(DBF,'utf8'));try{fs.copyFileSync(DBF,DBF+'.bak')}catch(_){}}catch(e){if(fs.existsSync(DBF)){try{fs.copyFileSync(DBF,DBF+'.corrupt-'+Date.now())}catch(_){}}db=require('./seed.js')()}
const save=()=>{const t=DBF+'.tmp';fs.writeFileSync(t,JSON.stringify(db));fs.renameSync(t,DBF)};save();
const str=(v,n)=>String(v==null?'':v).trim().slice(0,n),J=(res,o,c)=>{res.writeHead(c||200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(o))};
const sign=v=>crypto.createHmac('sha256',SECRET).update(v).digest('hex');
const eq=(a,b)=>crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
const authed=req=>{const m=/(?:^|; )s=([^;]+)/.exec(req.headers.cookie||'');if(!m)return false;const[e,s]=m[1].split('.');return !!s&&Date.now()<+e&&eq(s,sign(e))};
const tries={};
function sniff(b){if(b.length<12)return'';if(b[0]==0x89&&b[1]==0x50&&b[2]==0x4e&&b[3]==0x47)return'png';if(b[0]==0xff&&b[1]==0xd8&&b[2]==0xff)return'jpg';if(b.slice(0,4).toString()=='RIFF'&&b.slice(8,12).toString()=='WEBP')return'webp';if(b.slice(0,3).toString()=='GIF')return'gif';if(b.length<2e6&&/<svg[\s>]/i.test(b.slice(0,2000).toString('utf8'))){const t=b.toString('utf8');if(!/<script|javascript:|\son\w+\s*=|<foreignObject|<iframe|<!ENTITY/i.test(t))return'svg'}return''}
const delFile=it=>{if(it.img){try{fs.unlinkSync(path.join(IMG,it.img))}catch(e){}}it.img='';it.credit=null};
const imgOk=it=>{try{const b=fs.readFileSync(path.join(IMG,it.img));return !!sniff(b)}catch(e){return false}};
// ---------- الاستيراد ----------
const imp={running:false,total:0,done:0,ok:0,failed:0,current:''};
async function jget(u){const r=await fetch(u,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}
async function importOne(it){
 let id=it.qid;
 if(!id){const s=await jget(`${WD}/w/api.php?action=wbsearchentities&search=${encodeURIComponent(it.n)}&language=en&type=item&limit=1&format=json`);id=s.search&&s.search[0]&&s.search[0].id;if(!id)throw new Error('لم يُوجد في Wikidata')}
 const e=await jget(`${WD}/w/api.php?action=wbgetentities&ids=${id}&props=claims&format=json`);
 const cl=(e.entities&&e.entities[id]&&e.entities[id].claims)||{},c=(cl[it.prop||'P18']||cl.P18||[])[0];
 const f=c&&c.mainsnak&&c.mainsnak.datavalue&&c.mainsnak.datavalue.value;if(!f)throw new Error('لا توجد صورة في Wikidata');
 const q=await jget(`${CM}/w/api.php?action=query&titles=${encodeURIComponent('File:'+f)}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=640&format=json`);
 const pg=Object.values((q.query&&q.query.pages)||{})[0],ii=pg&&pg.imageinfo&&pg.imageinfo[0];if(!ii)throw new Error('الملف غير موجود في Commons');
 const m=ii.extmetadata||{},lic=(m.LicenseShortName&&m.LicenseShortName.value)||'';
 if(!/^(cc0|public domain|pd|cc[- ]by)/i.test(lic)||/-nc|-nd|non-?free|fair use/i.test(lic))throw new Error('ترخيص غير مسموح: '+(lic||'غير معروف'));
 const r=await fetch(ii.thumburl||ii.url,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('تعذّر التحميل HTTP '+r.status);
 const buf=Buffer.from(await r.arrayBuffer()),ext=sniff(buf);
 if(!ext)throw new Error('الملف ليس صورة سليمة');if(buf.length<1000||buf.length>8e6)throw new Error('حجم الصورة غير مناسب');
 delFile(it);it.img=it.id+'.'+ext;fs.writeFileSync(path.join(IMG,it.img),buf);
 it.credit={by:str(String(m.Artist&&m.Artist.value||'').replace(/<[^>]*>/g,''),150),lic,src:ii.descriptionurl||CM+'/wiki/File:'+encodeURIComponent(f)};
}
async function importWikiOne(it){
 const q=await jget(`${WP}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(it.n+(it.w?' '+it.w:'')+' character')}&gsrlimit=1&prop=pageimages&piprop=thumbnail&pithumbsize=640&format=json`);
 const pg=Object.values((q.query&&q.query.pages)||{})[0];if(!pg)throw new Error('لا نتيجة في ويكيبيديا');
 const src=pg.thumbnail&&pg.thumbnail.source;if(!src)throw new Error('صفحة «'+pg.title+'» بلا صورة');
 const r=await fetch(src,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('تعذّر التحميل HTTP '+r.status);
 const buf=Buffer.from(await r.arrayBuffer()),ext=sniff(buf);if(!ext)throw new Error('الملف ليس صورة سليمة');if(buf.length<1000||buf.length>8e6)throw new Error('حجم الصورة غير مناسب');
 delFile(it);it.img=it.id+'.'+ext;fs.writeFileSync(path.join(IMG,it.img),buf);
 it.credit={by:'صورة صفحة «'+str(pg.title,80)+'» في ويكيبيديا',lic:'ويكيبيديا (للاستخدام الشخصي)',src:WP+'/wiki/'+encodeURIComponent(String(pg.title).replace(/ /g,'_'))};
}
async function runImport(retry,wiki){
 if(imp.running)return;
 const man=new Set(db.catalogs.filter(c=>c.manual).map(c=>c.id));
 const todo=db.items.filter(i=>wiki?(man.has(i.c)&&!i.img&&(retry?i.status=='failed':(!i.status||i.status=='pending'))):(!man.has(i.c)&&(retry?i.status=='failed':(!i.status||i.status=='pending'))));
 Object.assign(imp,{running:true,total:todo.length,done:0,ok:0,failed:0,current:''});
 let k=0;
 const w=async()=>{while(k<todo.length){const it=todo[k++];imp.current=it.n;
  try{if(wiki){await importWikiOne(it);it.status='review'}else{await importOne(it);it.status='ok'}it.err='';imp.ok++}catch(e){it.status='failed';it.err=str(e.message||e,120);imp.failed++}
  imp.done++;if(imp.done%5==0)save();await new Promise(r=>setTimeout(r,150))}};
 try{await Promise.all([w(),w(),w()])}finally{save();imp.running=false;imp.current=''}
}
// ---------- API عام ----------
const pub=()=>({catalogs:db.catalogs.map(c=>{const items=db.items.filter(i=>i.c==c.id&&i.status=='ok'&&i.img&&imgOk(i)).map(i=>({a:i.a,n:i.n,c:c.id,img:'/img/'+i.img}));return{id:c.id,n:c.n,l:c.l,e:c.e,img:items[0]&&items[0].img,items}})});
function body(req){return new Promise((ok,no)=>{const b=[];let n=0;req.on('data',c=>{n+=c.length;if(n>12e6){no(new Error('الحجم كبير'));req.destroy()}else b.push(c)});req.on('end',()=>{try{ok(b.length?JSON.parse(Buffer.concat(b)):{})}catch(e){no(new Error('JSON غير صالح'))}});req.on('error',no)})}
async function admin(req,res,u,p,M){
 const ip=req.socket.remoteAddress||'';
 if(p=='/api/admin/login'&&M=='POST'){
  const t=(tries[ip]=(tries[ip]||[]).filter(x=>Date.now()-x<6e5));if(t.length>=5)return J(res,{error:'محاولات كثيرة، انتظر 10 دقائق'},429);
  if(!PASS)return J(res,{error:'لم يتم ضبط ADMIN_PASSWORD على الخادم'},503);
  const b=await body(req);if(!eq(str(b.password,200),PASS)){t.push(Date.now());return J(res,{error:'كلمة المرور غير صحيحة'},401)}
  const e=Date.now()+12*36e5,sec=(req.headers['x-forwarded-proto']=='https'||req.socket.encrypted)?'; Secure':'';
  res.setHeader('Set-Cookie',`s=${e}.${sign(''+e)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${sec}`);return J(res,{ok:true})}
 if(p=='/api/admin/logout'){res.setHeader('Set-Cookie','s=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return J(res,{ok:true})}
 if(p=='/api/admin/me')return J(res,{ok:authed(req)});
 if(!authed(req))return J(res,{error:'غير مصرّح'},401);
 if(M!='GET'&&!/json/.test(req.headers['content-type']||''))return J(res,{error:'نوع الطلب غير مدعوم'},415);
 if(p=='/api/admin/data'){const ok=db.items.filter(i=>i.status=='ok');
  return J(res,{catalogs:db.catalogs,items:db.items,stats:{catalogs:db.catalogs.length,items:db.items.length,ok:ok.length,failed:db.items.filter(i=>i.status=='failed').length,review:db.items.filter(i=>i.status=='review').length,pending:db.items.filter(i=>!i.status||i.status=='pending').length,broken:ok.filter(i=>!i.img||!imgOk(i)).length},imp})}
 if(p=='/api/admin/import'&&M=='GET')return J(res,imp);
 if(p=='/api/admin/import'&&M=='POST'){const b=await body(req);if(imp.running)return J(res,{error:'الاستيراد يعمل حاليًا'},409);runImport(!!b.retry,!!b.wiki).catch(console.error);return J(res,{started:true})}
 if(p=='/api/admin/approve'&&M=='POST'){const b=await body(req);let n=0;for(const i of db.items)if(i.status=='review'&&i.img&&(b.all?(!b.c||i.c==b.c):i.id==b.id)){if(b.reject){delFile(i);i.status='pending'}else i.status='ok';n++}save();return J(res,{ok:true,n})}
 if(p=='/api/admin/check'&&M=='POST'){let n=0;for(const i of db.items)if(i.status=='ok'&&(!i.img||!imgOk(i))){i.status='failed';i.err='الصورة مفقودة أو تالفة';i.img='';n++}save();return J(res,{broken:n})}
 if(p=='/api/admin/catalog'&&M=='POST'){const b=await body(req),id=str(b.id,30);if(!/^[a-z0-9_-]{2,30}$/.test(id))return J(res,{error:'المعرّف: حروف إنجليزية صغيرة وأرقام فقط'},400);
  const n=str(b.n,60);if(!n)return J(res,{error:'الاسم مطلوب'},400);const o={id,n,l:str(b.l,40)||'تغيير العنصر',e:str(b.e,8)||'🎯',prop:/^P\d+$/.test(b.prop||'')?b.prop:'P18',manual:!!b.manual},i=db.catalogs.findIndex(c=>c.id==id);
  i>=0?db.catalogs[i]=o:db.catalogs.push(o);save();return J(res,{ok:true})}
 if(p=='/api/admin/catalog'&&M=='DELETE'){const id=u.searchParams.get('id');db.items.filter(i=>i.c==id).forEach(delFile);db.items=db.items.filter(i=>i.c!=id);db.catalogs=db.catalogs.filter(c=>c.id!=id);save();return J(res,{ok:true})}
 if(p=='/api/admin/item'&&M=='POST'){const b=await body(req),cat=db.catalogs.find(c=>c.id==b.c);if(!cat)return J(res,{error:'الكتالوج غير موجود'},400);
  const a=str(b.a,80),n=str(b.n,80);if(!a||!n)return J(res,{error:'الاسم العربي والإنجليزي مطلوبان'},400);
  const qid=/^Q\d+$/.test(b.qid||'')?b.qid:undefined;let it=b.id&&db.items.find(i=>i.id==b.id);
  if(it){if(it.n!=n||it.qid!=qid){delFile(it);it.status='pending'}Object.assign(it,{a,n,qid})}
  else db.items.push({id:crypto.randomUUID().slice(0,8),c:cat.id,a,n,qid,prop:cat.prop,status:'pending'});
  save();return J(res,{ok:true})}
 if(p=='/api/admin/item'&&M=='DELETE'){const it=db.items.find(i=>i.id==u.searchParams.get('id'));if(it){delFile(it);db.items=db.items.filter(i=>i!==it);save()}return J(res,{ok:true})}
 if(p=='/api/admin/upload'&&M=='POST'){const b=await body(req),it=db.items.find(i=>i.id==b.id);if(!it)return J(res,{error:'العنصر غير موجود'},404);
  const buf=Buffer.from(String(b.data||''),'base64'),ext=sniff(buf);if(!ext)return J(res,{error:'الملف ليس صورة سليمة (PNG/JPG/WEBP/GIF/SVG)'},400);if(buf.length>8e6)return J(res,{error:'الحد الأقصى 8MB'},400);
  delFile(it);it.img=it.id+'.'+ext;fs.writeFileSync(path.join(IMG,it.img),buf);it.status='ok';it.err='';it.credit={by:str(b.credit,150)||'رفع يدوي',lic:'مرفوعة بواسطة مالك الموقع',src:''};save();return J(res,{ok:true})}
 return J(res,{error:'غير موجود'},404);
}
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml'};
const CSP="default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
function sendFile(res,fp,cache){fs.readFile(fp,(e,b)=>{if(e){res.writeHead(404);return res.end('Not found')}const x=path.extname(fp);res.writeHead(200,{'Content-Type':MIME[x]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':cache||'no-cache',...(x=='.html'?{'Content-Security-Policy':CSP}:x=='.svg'?{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"}:{})});res.end(b)})}
http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://x'),p=u.pathname,M=req.method;
 if(p=='/api/catalogs'&&M=='GET')return J(res,pub());
 if(p=='/api/credits'&&M=='GET')return J(res,db.items.filter(i=>i.status=='ok'&&i.credit).map(i=>({n:i.n,...i.credit})));
 if(p.startsWith('/api/admin/'))return await admin(req,res,u,p,M);
 if(p.startsWith('/img/')){const f=p.slice(5);if(!/^[\w.-]+$/.test(f))return J(res,{error:'x'},400);return sendFile(res,path.join(IMG,f),'public, max-age=86400')}
 if(p=='/')return sendFile(res,path.join(PUB,'index.html'));
 if(p=='/admin')return sendFile(res,path.join(PUB,'admin.html'));
 const fp=path.normalize(path.join(PUB,p));if(!fp.startsWith(PUB+path.sep)||p.endsWith('/'))return J(res,{error:'غير موجود'},404);return sendFile(res,fp);
}catch(e){console.error(e);if(!res.headersSent)J(res,{error:str(e.message,100)||'خطأ في الخادم'},500)}}).listen(PORT,()=>{console.log('البيانات والصور محفوظة في: '+DATA);console.log('MORS GUESS على المنفذ '+PORT+(PASS?'':' — تحذير: لم يتم ضبط ADMIN_PASSWORD'))});
