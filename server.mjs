import http from 'node:http';
import {randomBytes, createHash, scrypt as derive, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {mkdir, readFile, writeFile, access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const root = path.dirname(fileURLToPath(import.meta.url));
const data = path.join(root, '.data');
const scrypt = promisify(derive);
let cluster;
let connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  await mkdir(data, {recursive:true, mode:0o700});
  const secretFile = path.join(data, 'db-password');
  try { await writeFile(secretFile, randomBytes(32).toString('hex'), {flag:'wx', mode:0o600}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const password = await readFile(secretFile, 'utf8');
  const port = Number(process.env.PGPORT || 55432);
  const directory = path.join(data, 'postgres');
  cluster = new EmbeddedPostgres({databaseDir:directory, user:'akvaryum', password, port,
    authMethod:'scram-sha-256', persistent:true, autoRehydrateSymlinks:true,
    postgresFlags:['-h','127.0.0.1','-k',data]});
  try { await access(path.join(directory,'PG_VERSION')); }
  catch { await cluster.initialise(); }
  await cluster.start();
  const admin = new pg.Client({host:'127.0.0.1',port,user:'akvaryum',password,database:'postgres'});
  await admin.connect();
  if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname='akvaryum'")).rowCount)
    await admin.query('CREATE DATABASE akvaryum');
  await admin.end();
  connectionString = 'postgres://akvaryum:'+password+'@127.0.0.1:'+port+'/akvaryum';
}
const pool = new pg.Pool({connectionString});
await pool.query(`
  CREATE TABLE IF NOT EXISTS teachers (
    username text PRIMARY KEY, display_name text NOT NULL, salt text NOT NULL, password_hash text NOT NULL,
    classroom_state jsonb NOT NULL DEFAULT '{}', revision integer NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY, username text NOT NULL REFERENCES teachers(username) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS student_access (
    teacher text NOT NULL REFERENCES teachers(username) ON DELETE CASCADE,
    class_id text NOT NULL, fish_id text NOT NULL, code_hash text UNIQUE NOT NULL,
    session_hash text UNIQUE, expires_at timestamptz,
    PRIMARY KEY (teacher, class_id, fish_id)
  );
  ALTER TABLE student_access ADD COLUMN IF NOT EXISTS feeding jsonb,
  ADD COLUMN IF NOT EXISTS tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS feed_credits integer NOT NULL DEFAULT 0
`);
function fail(status,message) { throw Object.assign(new Error(message),{status}); }
const digest = token => createHash('sha256').update(token).digest('hex');
async function body(req) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > 4*1024*1024) fail(413,'Kayıt çok büyük.');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}'); }
  catch { fail(400,'Geçersiz istek.'); }
}
function classKey(teacher, classId) {
  return 'aquarium.user.' + encodeURIComponent(teacher) + '.class.' + encodeURIComponent(classId) + '.v1';
}

async function applyFeeding(state, teacher) {
  const {rows} = await pool.query('SELECT class_id,fish_id,feeding FROM student_access WHERE teacher=$1 AND feeding IS NOT NULL',[teacher]);
  const classes = new Map();
  for (const row of rows) {
    const key = classKey(teacher,row.class_id);
    if (!state[key]) continue;
    if (!classes.has(key)) classes.set(key,JSON.parse(state[key]));
    const fish = classes.get(key).find(item => item.id === row.fish_id);
    if (fish) Object.assign(fish,row.feeding);
  }
  for (const [key, fish] of classes) state[key] = JSON.stringify(fish);
}

async function feedStudent(token) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows:[student]} = await client.query(`SELECT a.*,t.classroom_state FROM student_access a
      JOIN teachers t ON t.username=a.teacher WHERE a.session_hash=$1 AND a.expires_at>now() FOR UPDATE OF a`,[digest(token)]);
    if (!student) fail(401,'Öğrenci girişi yapın.');
    if (student.feed_credits < 1) fail(403,'Yem hakkı için önce bir görevi tamamla.');
    const key = classKey(student.teacher,student.class_id);
    const fish = JSON.parse(student.classroom_state[key] || '[]').find(item => item.id === student.fish_id);
    if (!fish) fail(404,'Öğrenci kaydı bulunamadı.');
    Object.assign(fish,student.feeding);
    const now = Date.now();
    const day = Math.floor(now/86400000);
    if (fish.lastGrowthFeedDay !== day) {
      let streak = fish.lastGrowthFeedDay === day-1 ? (fish.dailyFeedStreak || 0)+1 : 1;
      let level = fish.growthLevel || 0;
      let size = fish.targetSize ?? fish.size ?? 1;
      if (streak >= 7+level*3) {
        size = Math.min(1.5,size+Math.max(.022,.06-level*.006));
        level++;
        streak = 0;
      }
      const feeding = {lastFedAt:now,lastGrowthFeedDay:day,dailyFeedStreak:streak,growthLevel:level,
        size,targetSize:size,health:Math.min(100,(fish.health ?? 100)+35)};
      student.feeding = feeding;
    }
    await client.query('UPDATE student_access SET feeding=$1, feed_credits=feed_credits-1 WHERE teacher=$2 AND class_id=$3 AND fish_id=$4',
      [JSON.stringify(student.feeding || {}),student.teacher,student.class_id,student.fish_id]);

    await client.query('COMMIT');
    return {};
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function completeStudentTask(token, req) {
  const {taskId} = await body(req);
  const result = await pool.query("UPDATE student_access SET tasks=(SELECT jsonb_agg(CASE WHEN item->>'id'=$1 AND item->>'status'='assigned' THEN jsonb_set(item,'{status}','\"completed\"'::jsonb) ELSE item END) FROM jsonb_array_elements(tasks) item), feed_credits=feed_credits+1 WHERE session_hash=$2 AND expires_at>now() AND EXISTS(SELECT 1 FROM jsonb_array_elements(tasks) item WHERE item->>'id'=$1 AND item->>'status'='assigned') RETURNING tasks,feed_credits",[taskId,digest(token)]);
  if (!result.rowCount) fail(409,'Görev bulunamadı veya zaten tamamlandı.');
  return result.rows[0];
}

function studentFish(state, teacher, classId, fishId) {
  const key = classKey(teacher,classId);
  const classmates = JSON.parse(state[key] || '[]');
  const fish = classmates.find(item => item.id === fishId);
  if (!fish) fail(404, 'Öğrenci kaydı bulunamadı.');
  const classes = JSON.parse(state['aquarium.classes.' + encodeURIComponent(teacher) + '.v1'] || '[]');
  const classroom = classes.find(item => item.id === classId);
  return {className:classroom?.name || '3/A Sınıfı', theme:classroom?.theme || 'starfish',
    school:classmates.map(item => ({own:item.id === fishId, type:item.typeKey, x:item.x, y:item.y, size:item.size, direction:item.direction})),
    name:fish.name, type:fish.typeKey, fed:fish.lastGrowthFeedDay === Math.floor(Date.now()/86400000),
    streak:fish.dailyFeedStreak || 0};
}

async function studentApi(req, res, route) {
  const cookie = /(?:^|;\s*)student_sid=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1] || '';
  if (req.method === 'POST' && route === '/api/student/login') {
    const {code} = await body(req);
    if (typeof code !== 'string') fail(400, 'Öğrenci kodunu girin.');
    const session = randomBytes(32).toString('hex');
    const found = await pool.query("UPDATE student_access SET session_hash=$1, expires_at=now()+interval '8 hours' WHERE code_hash=$2",
      [digest(session), digest(code.trim().toUpperCase())]);
    if (!found.rowCount) fail(401, 'Öğrenci kodu geçersiz.');
    res.setHeader('Set-Cookie','student_sid='+session+'; HttpOnly; SameSite=Strict; Path=/api/student; Max-Age=28800');
    return {};
  }
  if (req.method === 'POST' && route === '/api/student/logout') {
    await pool.query('UPDATE student_access SET session_hash=NULL WHERE session_hash=$1',[digest(cookie)]);
    res.setHeader('Set-Cookie','student_sid=; HttpOnly; SameSite=Strict; Path=/api/student; Max-Age=0');
    return {};
  }
  if (req.method === 'POST' && route === '/api/student/feed') return feedStudent(cookie);
  if (req.method === 'POST' && route === '/api/student/complete-task') return completeStudentTask(cookie,req);
  if (req.method === 'GET' && route === '/api/student/me') {
    const {rows:[row]} = await pool.query(`SELECT a.teacher,a.class_id,a.fish_id,t.classroom_state
      FROM student_access a JOIN teachers t ON t.username=a.teacher
      WHERE a.session_hash=$1 AND a.expires_at>now()`,[digest(cookie)]);
    if (!row) fail(401,'Öğrenci girişi yapın.');
    await applyFeeding(row.classroom_state,row.teacher);
    const profile = studentFish(row.classroom_state,row.teacher,row.class_id,row.fish_id);
    const {rows:[access]} = await pool.query('SELECT tasks,feed_credits FROM student_access WHERE session_hash=$1',[digest(cookie)]);
    profile.tasks = Array.isArray(access?.tasks) ? access.tasks : [];
    profile.feedCredits = Number.isInteger(access?.feed_credits) ? access.feed_credits : 0;
    return profile;
  }
  fail(404,'Bulunamadı.');
}

async function api(req,res,route) {
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  const token = /(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1] || '';
  if (req.method === 'POST' && (req.headers['content-type'] !== 'application/json' ||
      (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host))) fail(403,'İstek reddedildi.');
  if (route.startsWith('/api/student/')) return studentApi(req,res,route);
  if (req.method === 'POST' && ['/api/login','/api/register'].includes(route)) {
    const {displayName,password} = await body(req);
    if (typeof displayName !== 'string' || typeof password !== 'string' ||
        displayName.trim().length < 3 || displayName.length > 20 || password.length < 4 || password.length > 64)
      fail(400,'Kullanıcı adı veya şifre geçersiz.');
    const key = displayName.trim().toLocaleLowerCase('tr-TR');
    if (route.endsWith('/register')) {
      const salt = randomBytes(16).toString('hex');
      const hash = (await scrypt(password,salt,64)).toString('hex');
      const created = await pool.query('INSERT INTO teachers(username,display_name,salt,password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',[key,displayName.trim(),salt,hash]);
      if (!created.rowCount) fail(409,'Bu kullanıcı adı zaten kayıtlı.');
    } else {
      const {rows:[user]} = await pool.query('SELECT salt,password_hash FROM teachers WHERE username=$1',[key]);
      const hash = await scrypt(password,user?.salt || 'unregistered',64);
      if (!user || !timingSafeEqual(hash,Buffer.from(user.password_hash,'hex'))) fail(401,'Kullanıcı adı veya şifre hatalı.');
    }
    const session = randomBytes(32).toString('hex');
    await pool.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '7 days')",[digest(session),key]);
    res.setHeader('Set-Cookie','sid='+session+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800');
    return {};
  }
  const {rows:[session]} = await pool.query('SELECT username FROM sessions WHERE token_hash=$1 AND expires_at>now()',[digest(token)]);
  if (!session) fail(401,'Oturum açmanız gerekiyor.');
  const key = session.username;
  if (route === '/api/assign-task' && req.method === 'POST') {
    const {classId,fishId,task} = await body(req);
    const labels = {reading:'Kitap oku',homework:'Ödevini yap',review:'Konu tekrarı'};
    if (!labels[task]) fail(400,'Görev seçimi geçersiz.');
    const {rows:[owner]} = await pool.query('SELECT classroom_state FROM teachers WHERE username=$1',[key]);
    studentFish(owner.classroom_state,key,classId,fishId);
    const result = await pool.query('UPDATE student_access SET tasks=tasks || $1::jsonb WHERE teacher=$2 AND class_id=$3 AND fish_id=$4 RETURNING fish_id',
      [JSON.stringify([{id:randomBytes(8).toString('hex'),type:task,label:labels[task],status:'assigned'}]),key,classId,fishId]);
    if (!result.rowCount) fail(400,'Önce öğrenci için giriş kodu oluşturun.');
    return {message:'Görev atandı: '+labels[task]};
  }
  if (route === '/api/student-code' && req.method === 'POST') {
    const {classId,fishId} = await body(req);
    if (typeof classId !== 'string' || typeof fishId !== 'string') fail(400,'Öğrenci seçin.');
    const {rows:[owner]} = await pool.query('SELECT classroom_state FROM teachers WHERE username=$1',[key]);
    studentFish(owner.classroom_state,key,classId,fishId);
    const code = randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-');
    await pool.query(`INSERT INTO student_access(teacher,class_id,fish_id,code_hash) VALUES($1,$2,$3,$4)
      ON CONFLICT(teacher,class_id,fish_id) DO UPDATE SET code_hash=excluded.code_hash,session_hash=NULL,expires_at=NULL`,
      [key,classId,fishId,digest(code)]);
    return {code};
  }
  if (route === '/api/logout' && req.method === 'POST') {
    await pool.query('DELETE FROM sessions WHERE token_hash=$1',[digest(token)]);
    res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return {};
  }
  if (route === '/api/state' && req.method === 'POST') {
    const {state,revision} = await body(req);
    if (!state || Array.isArray(state) || typeof state !== 'object' || !Number.isSafeInteger(revision)) fail(400,'Geçersiz kayıt.');
    const result = await pool.query('UPDATE teachers SET classroom_state=$1,revision=revision+1 WHERE username=$2 AND revision=$3 RETURNING revision',[JSON.stringify(state),key,revision]);
    if (!result.rowCount) fail(409,'Başka bir oturum kaydı değiştirdi. Sayfayı yenileyin.');
    return result.rows[0];
  }
  if (req.method === 'GET' && (route === '/api/me' || route.startsWith('/api/visit/'))) {
    const owner = route === '/api/me' ? key : decodeURIComponent(route.slice(11));
    const {rows:[user]} = await pool.query('SELECT username AS key,display_name AS "displayName",classroom_state AS state,revision FROM teachers WHERE username=$1',[owner]);
    if (!user) fail(404,'Öğretmen bulunamadı.');
    await applyFeeding(user.state,owner);
    if (route === '/api/me') user.members = (await pool.query('SELECT username AS key,display_name AS "displayName" FROM teachers ORDER BY display_name')).rows;
    return user;
  }
  fail(404,'Bulunamadı.');
}
const server = http.createServer(async (req,res) => {
  try {
    const route = new URL(req.url,'http://localhost').pathname;
    if (route.startsWith('/api/')) return res.end(JSON.stringify(await api(req,res,route)));
    const file = route === '/' ? 'index.html' : route === '/ogrenci' ? 'ogrenci.html' : route.slice(1);
    if (req.method !== 'GET' || !/^(index\.html|ogrenci\.html|ogrenci\.js|styles\.css|script\.js|assets\/[\w-]+\.png)$/.test(file)) fail(404,'Bulunamadı.');
    const bytes = await readFile(path.join(root,file));
    res.setHeader('Content-Type',({'html':'text/html','js':'text/javascript','css':'text/css','png':'image/png'})[file.split('.').pop()]);
    res.end(bytes);
  } catch (error) {
    res.statusCode = error.status || (error.code === 'ENOENT' ? 404 : 500);
    if (res.statusCode === 500) console.error(error.message);
    res.end(JSON.stringify({error:error.status ? error.message : 'İstek tamamlanamadı.'}));
  }
});
server.listen(Number(process.env.PORT || 8000),'127.0.0.1',()=>console.log('Akvaryum: http://127.0.0.1:'+server.address().port));
async function stop() { server.close(); await pool.end(); if (cluster) await cluster.stop(); }
process.once('SIGTERM',stop);
process.once('SIGINT',stop);
