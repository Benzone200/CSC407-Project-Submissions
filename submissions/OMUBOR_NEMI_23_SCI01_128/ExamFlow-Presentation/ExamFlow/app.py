import sqlite3, os, secrets, hashlib, hmac, json, datetime, csv, io, html, re
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlencode, urlsplit
from contextlib import contextmanager, closing
from http.cookies import SimpleCookie
from pathlib import Path
ROOT=Path(__file__).parent
DB=Path(os.environ.get('EXAMFLOW_DB',ROOT/'examflow.sqlite3'))
SLOTS=['09:00–11:00','12:00–14:00','15:00–17:00']
def connect():
 c=sqlite3.connect(DB); c.row_factory=sqlite3.Row; c.execute('PRAGMA foreign_keys=ON'); return c
@contextmanager
def database():
 with closing(connect()) as c, c:
  yield c

def hashpw(p,s=None):
 s=s or secrets.token_hex(16); return s+':'+hashlib.pbkdf2_hmac('sha256',p.encode(),bytes.fromhex(s),600000).hex()
def check(p,h): return hmac.compare_digest(hashpw(p,h.split(':')[0]),h)
def init():
 with database() as c:
  c.executescript('''CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, name TEXT NOT NULL, role TEXT CHECK(role IN ('admin','student','invigilator')), password TEXT NOT NULL, must_change INTEGER DEFAULT 1);
 CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE);
 CREATE TABLE IF NOT EXISTS courses(id INTEGER PRIMARY KEY,code TEXT UNIQUE COLLATE NOCASE,name TEXT,department INTEGER REFERENCES departments(id),level TEXT,expected INTEGER CHECK(expected>0));
 CREATE TABLE IF NOT EXISTS venues(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,capacity INTEGER CHECK(capacity>0));
 CREATE TABLE IF NOT EXISTS registrations(student INTEGER REFERENCES users(id),course INTEGER REFERENCES courses(id),PRIMARY KEY(student,course));
 CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY,course INTEGER UNIQUE REFERENCES courses(id),venue INTEGER REFERENCES venues(id),staff INTEGER REFERENCES users(id),day TEXT,slot TEXT,UNIQUE(venue,day,slot),UNIQUE(staff,day,slot));
 CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),session TEXT,semester TEXT,start TEXT,end TEXT);
 CREATE TABLE IF NOT EXISTS publication(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT,stamp TEXT);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user INTEGER REFERENCES users(id),csrf TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,stamp TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY,message TEXT,stamp TEXT DEFAULT CURRENT_TIMESTAMP);
 ''')
  c.execute('BEGIN IMMEDIATE')
  c.execute("INSERT OR IGNORE INTO settings VALUES(1,'2026/2027','First','2026-12-14','2026-12-18')")
  if not c.execute('SELECT 1 FROM users').fetchone():
   p=os.environ.get('EXAMFLOW_ADMIN_PASSWORD') or secrets.token_urlsafe(15)
   c.execute('INSERT INTO users(username,name,role,password) VALUES(?,?,?,?)',('admin','Examination Officer','admin',hashpw(p)))
   c.commit()
   print('Initial administrator: admin / '+p,flush=True)
def rows(c,q,a=()): return [dict(r) for r in c.execute(q,a)]
def setting(c): return dict(c.execute('SELECT * FROM settings').fetchone())
def exams(c): return rows(c,'''SELECT e.*,co.code,co.name title,d.name department,co.department department_id,co.level,v.name venue_name,u.name staff_name FROM exams e JOIN courses co ON co.id=e.course JOIN departments d ON d.id=co.department JOIN venues v ON v.id=e.venue JOIN users u ON u.id=e.staff ORDER BY day,slot,code''')
def validate(c,course,venue,staff,day,slot,ignore=0):
 s=setting(c); co=c.execute('SELECT * FROM courses WHERE id=?',(course,)).fetchone(); v=c.execute('SELECT * FROM venues WHERE id=?',(venue,)).fetchone()
 if not co or not v or not c.execute("SELECT 1 FROM users WHERE id=? AND role='invigilator'",(staff,)).fetchone(): raise ValueError('Choose valid course, venue and invigilator.')
 if datetime.date.fromisoformat(day).isoformat()!=day: raise ValueError('Use a date in YYYY-MM-DD format.')
 if not s['start']<=day<=s['end'] or slot not in SLOTS: raise ValueError('Invalid exam date or time slot.')
 n=c.execute('SELECT count(*) FROM registrations WHERE course=?',(course,)).fetchone()[0]
 if v['capacity']<max(n,co['expected']): raise ValueError('Insufficient venue capacity.')
 for e in exams(c):
  if e['id']==ignore: continue
  if e['course']==course: raise ValueError('Course already scheduled.')
  if (e['day'],e['slot'])!=(day,slot): continue
  if e['venue']==venue or e['staff']==staff: raise ValueError('Venue or invigilator clash.')
  if (e['department_id'],e['level'])==(co['department'],co['level']) or c.execute('SELECT 1 FROM registrations a JOIN registrations b ON a.student=b.student WHERE a.course=? AND b.course=?',(course,e['course'])).fetchone(): raise ValueError('Student examination clash.')
def generate(c):
 c.execute('DELETE FROM exams'); s=setting(c); start=datetime.date.fromisoformat(s['start']); end=datetime.date.fromisoformat(s['end']); missing=[]
 venues=rows(c,'SELECT * FROM venues ORDER BY capacity,id')
 staff=rows(c,"SELECT id FROM users WHERE role='invigilator' ORDER BY id")
 for co in rows(c,'SELECT courses.*, max(expected, (SELECT count(*) FROM registrations WHERE course=courses.id)) AS demand FROM courses ORDER BY demand DESC,id'):
  found=False
  for i in range((end-start).days+1):
   day=str(start+datetime.timedelta(days=i))
   for slot in SLOTS:
    for v in venues:
     if v['capacity']<co['demand']: continue
     for u in staff:
      try: validate(c,co['id'],v['id'],u['id'],day,slot)
      except ValueError: continue
      c.execute('INSERT INTO exams(course,venue,staff,day,slot) VALUES(?,?,?,?,?)',(co['id'],v['id'],u['id'],day,slot)); found=True; break
     if found: break
    if found: break
   if found: break
  if not found: missing.append(co['code'])
 return 'Generated draft. Unscheduled: '+', '.join(missing) if missing else 'All courses scheduled.'
def esc(x): return html.escape(str(x or ''),quote=True)
def table(data,keys,action=None):
 return '<div class="scroll"><table><thead><tr>'+''.join('<th>'+esc(k.replace('_',' ').title())+'</th>' for k in keys)+('<th>Action</th>' if action else '')+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+esc(r.get(k))+'</td>' for k in keys)+('<td>'+action(r)+'</td>' if action else '')+'</tr>' for r in data)+'</tbody></table></div>' if data else '<p class="muted">No records yet.</p>'
def field(n,label=None,t='text',v=''): return f'<label>{esc(label or n.title())}<input required name="{n}" type="{t}" value="{esc(v)}"'+(' min="1"' if t=='number' else '')+'></label>'
def select(n,options,label=None): return f'<label>{esc(label or n.title())}<select required name="{n}">'+''.join(f'<option value="{esc(k)}">{esc(v)}</option>' for k,v in options)+'</select></label>'
def form(cs,act,body,button='Save'): return f'<form method="post"><input type="hidden" name="csrf" value="{esc(cs)}"><input type="hidden" name="action" value="{act}">{body}<button>{esc(button)}</button></form>'
def hidden(n,v): return f'<input type="hidden" name="{n}" value="{esc(v)}">'
def panel(title,body): return '<section><h2>'+esc(title)+'</h2>'+body+'</section>'
KEYS=['code','title','department','level','day','slot','venue_name','staff_name']
def published(c,u):
 p=c.execute('SELECT * FROM publication').fetchone(); data=json.loads(p['data']) if p else []
 if u['role']=='student': data=[r for r in data if u['id'] in r['students']]
 if u['role']=='invigilator': data=[r for r in data if r['staff']==u['id']]
 return data,p['stamp'] if p else 'Not published'
def admin_view(c,cs,page):
 ds=rows(c,'SELECT * FROM departments ORDER BY name'); co=rows(c,'SELECT c.*,d.name department_name FROM courses c JOIN departments d ON c.department=d.id ORDER BY code'); vs=rows(c,'SELECT * FROM venues ORDER BY name'); us=rows(c,'SELECT id,username,name,role FROM users ORDER BY name'); opts=lambda a,k='name':[(r['id'],r[k]) for r in a]; delete=lambda kind:lambda r:form(cs,'delete',hidden('kind',kind)+hidden('id',r['id']),'Delete'); s=setting(c)
 if page=='dashboard': return '<div class="banner"><h2>Welcome to ExamFlow</h2><p>Plan examinations and publish reliable timetables.</p><a class="btn" href="/?page=scheduling">Schedule examinations →</a></div><div class="cards">'+''.join(f'<section><span>{k}</span><strong>{v}</strong></section>' for k,v in [('Courses',len(co)),('Venues',len(vs)),('Students',sum(u['role']=='student' for u in us)),('Draft exams',len(exams(c)))])+'</div>'+panel('Current draft',table(exams(c),KEYS))
 if page=='departments': return panel('Add department',form(cs,'department',field('name')))+panel('Departments',table(ds,['name'],delete('departments')))
 if page=='courses': return panel('Add or edit course',form(cs,'course',select('id',[(0,'New course')]+opts(co,'code'),'Record')+field('code')+field('name','Course title')+select('department',opts(ds))+field('level')+field('expected','Expected students','number')))+panel('Courses',table(co,['code','name','department_name','level','expected'],delete('courses')))
 if page=='venues': return panel('Add or edit venue',form(cs,'venue',select('id',[(0,'New venue')]+opts(vs),'Record')+field('name')+field('capacity',t='number')))+panel('Venues',table(vs,['name','capacity'],delete('venues')))
 if page=='users': return panel('Create user account',form(cs,'user',field('username','Matric number / staff ID / username')+field('name','Full name')+select('role',[(r,r.title()) for r in ['student','invigilator','admin']])+field('password','Temporary password (12+ characters)','password')))+panel('Reset account password',form(cs,'reset_password',select('id',opts(us,'username'))+field('password','Temporary password','password')))+panel('Accounts',table(us,['username','name','role'],delete('users')))
 if page=='registrations': return panel('Register student for course',form(cs,'register',select('student',opts([u for u in us if u['role']=='student'],'username'))+select('course',opts(co,'code'))))+panel('Course registrations',table(rows(c,'SELECT r.*,u.username,u.name,c.code FROM registrations r JOIN users u ON u.id=r.student JOIN courses c ON c.id=r.course ORDER BY u.username,c.code'),['username','name','code'],lambda r:form(cs,'unregister',hidden('student',r['student'])+hidden('course',r['course']),'Remove')))
 if page=='scheduling': return panel('Automatic timetable generation','<p>Generation replaces the current draft. Publishing requires every course to be scheduled.</p><div class="actions">'+form(cs,'generate','','Generate draft')+form(cs,'publish','','Publish timetable')+form(cs,'clear','','Clear draft')+'</div>')+panel('Manually add or reschedule examination',form(cs,'exam',select('id',[(0,'New examination')]+[(e['id'],e['code']) for e in exams(c)],'Record')+select('course',opts(co,'code'))+select('venue',opts(vs))+select('staff',opts([u for u in us if u['role']=='invigilator']))+field('day','Exam date','date',s['start'])+select('slot',[(x,x) for x in SLOTS])))+panel('Draft timetable',table(exams(c),KEYS,delete('exams')))
 if page=='settings': return panel('Academic settings',form(cs,'settings',field('session',v=s['session'])+select('semester',[(s['semester'],s['semester'])]+[(x,x) for x in ['First','Second'] if x!=s['semester']])+field('start','Start date','date',s['start'])+field('end','End date','date',s['end'])))
 if page=='notices': return panel('Publish announcement',form(cs,'notice',field('message','Announcement')))+panel('Announcements',table(rows(c,'SELECT * FROM notices ORDER BY id DESC'),['message','stamp'],delete('notices')))
 if page=='audit': return panel('Activity log',table(rows(c,'SELECT * FROM audit ORDER BY id DESC LIMIT 200'),['actor','action','stamp']))
 return ''
def next_user_id(c):
 # Published assignments can outlive the corresponding accounts.
 highest=c.execute('SELECT coalesce(max(id), 0) FROM users').fetchone()[0]
 publication=c.execute('SELECT data FROM publication WHERE id=1').fetchone()
 if publication:
  for exam in json.loads(publication['data']):
   highest=max(highest, exam['staff'], max(exam['students'], default=0))
 return highest+1

def mutate(c,u,a,f):
 g=lambda k:f.get(k,'').strip()
 required=lambda *ks:all(g(k) and len(g(k))<=500 for k in ks)
 password=f.get('password','')
 def num(k):
  value=int(g(k))
  if not 0<=value<2**63: raise ValueError('Enter a number in the supported range.')
  return value
 if a=='password':
  if not check(f.get('old',''),u['password']): raise ValueError('Current password is incorrect.')
  if not 12<=len(password)<=500: raise ValueError('Use a password between 12 and 500 characters.')
  c.execute('UPDATE users SET password=?,must_change=0 WHERE id=?',(hashpw(password),u['id'])); c.execute('DELETE FROM sessions WHERE user=?',(u['id'],)); return 'Password changed. Please sign in again.'
 if u['role']!='admin' or u['must_change']: raise ValueError('Administrator access required.')
 if a=='department' and required('name'): c.execute('INSERT INTO departments(name) VALUES(?)',(g('name'),))
 elif a=='course' and required('code','name','level'):
  values=(g('code').upper(),g('name'),num('department'),g('level'),num('expected')); i=num('id')
  if i: c.execute('UPDATE courses SET code=?,name=?,department=?,level=?,expected=? WHERE id=?',values+(i,))
  else: c.execute('INSERT INTO courses(code,name,department,level,expected) VALUES(?,?,?,?,?)',values)
 elif a=='venue' and required('name'):
  if num('id'): c.execute('UPDATE venues SET name=?,capacity=? WHERE id=?',(g('name'),num('capacity'),num('id')))
  else: c.execute('INSERT INTO venues(name,capacity) VALUES(?,?)',(g('name'),num('capacity')))
 elif a=='user' and required('username','name'):
  if not 12<=len(password)<=500 or g('role') not in ['student','invigilator','admin']: raise ValueError('Choose a valid role and use a password between 12 and 500 characters.')
  c.execute('INSERT INTO users(id,username,name,role,password) VALUES(?,?,?,?,?)',(next_user_id(c),g('username'),g('name'),g('role'),hashpw(password)))
 elif a=='reset_password':
  if not 12<=len(password)<=500: raise ValueError('Use a password between 12 and 500 characters.')
  c.execute('UPDATE users SET password=?,must_change=1 WHERE id=?',(hashpw(password),num('id'))); c.execute('DELETE FROM sessions WHERE user=?',(num('id'),))
 elif a=='register':
  if not c.execute("SELECT 1 FROM users WHERE id=? AND role='student'",(num('student'),)).fetchone(): raise ValueError('Invalid student.')
  c.execute('INSERT INTO registrations VALUES(?,?)',(num('student'),num('course')))
 elif a=='unregister': c.execute('DELETE FROM registrations WHERE student=? AND course=?',(num('student'),num('course')))
 elif a=='exam':
  i=num('id'); vals=(num('course'),num('venue'),num('staff'),g('day'),g('slot')); validate(c,*vals,i)
  if i: c.execute('UPDATE exams SET course=?,venue=?,staff=?,day=?,slot=? WHERE id=?',vals+(i,))
  else: c.execute('INSERT INTO exams(course,venue,staff,day,slot) VALUES(?,?,?,?,?)',vals)
 elif a=='generate': return generate(c)
 elif a=='clear': c.execute('DELETE FROM exams')
 elif a=='publish':
  data=exams(c)
  if not data or len(data)!=c.execute('SELECT count(*) FROM courses').fetchone()[0]: raise ValueError('Schedule all courses before publishing.')
  for e in data:
   validate(c,e['course'],e['venue'],e['staff'],e['day'],e['slot'],e['id']); e['students']=[r[0] for r in c.execute('SELECT student FROM registrations WHERE course=?',(e['course'],))]
  c.execute('INSERT OR REPLACE INTO publication VALUES(1,?,CURRENT_TIMESTAMP)',(json.dumps(data),))
 elif a=='settings' and required('session','semester'):
  st=datetime.date.fromisoformat(g('start')); en=datetime.date.fromisoformat(g('end'))
  if not 0<=(en-st).days<=365 or g('semester') not in ['First','Second']: raise ValueError('Invalid academic period (maximum 366 days).')
  c.execute('UPDATE settings SET session=?,semester=?,start=?,end=? WHERE id=1',(g('session'),g('semester'),str(st),str(en)))
 elif a=='notice' and required('message'): c.execute('INSERT INTO notices(message) VALUES(?)',(g('message'),))
 elif a=='delete' and g('kind') in ['departments','courses','venues','users','exams','notices']:
  if g('kind')=='users':
   if num('id')==u['id']: raise ValueError('Cannot delete your own account.')
   c.execute('DELETE FROM sessions WHERE user=?',(num('id'),))
  c.execute('DELETE FROM '+g('kind')+' WHERE id=?',(num('id'),))
 else: raise ValueError('Invalid or incomplete request.')
 # Reject changes that would invalidate an existing draft.
 if a in ['course','venue','register','settings']:
  for e in exams(c): validate(c,e['course'],e['venue'],e['staff'],e['day'],e['slot'],e['id'])
 return 'Saved successfully.'
CSS='''*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#182b43;font:15px system-ui,sans-serif}aside{position:fixed;width:230px;inset:0 auto 0 0;background:#142b49;color:white;padding:24px 18px;overflow:auto}aside h1{margin:0;font-size:26px}aside p{color:#b9cce4;font-size:12px}nav a{display:block;padding:10px 12px;color:#e4edf8;text-decoration:none;border-radius:7px;margin:3px 0}nav a:hover,nav a.active{background:#2c537e}main{margin-left:230px;padding:30px;max-width:1500px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:24px}h1,h2,p{margin-top:0}h2{font-size:19px}section{background:white;border:1px solid #dfe7ef;border-radius:12px;padding:20px;margin-bottom:20px}.banner{background:linear-gradient(120deg,#173b68,#2868a9);color:white;padding:28px;border-radius:12px;margin-bottom:20px}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}.cards strong{display:block;font-size:32px;margin-top:8px}.muted,.cards span{color:#62758b}form{display:flex;flex-wrap:wrap;gap:12px;align-items:end}label{display:grid;gap:6px;font-size:13px;flex:1;min-width:140px}input,select{font:inherit;padding:10px;border:1px solid #cbd5e1;border-radius:7px;min-width:0;width:100%;background:white}button,.btn{background:#245fa7;color:white;border:0;border-radius:7px;padding:10px 14px;font:inherit;cursor:pointer;text-decoration:none;display:inline-block}.actions{display:flex;flex-wrap:wrap;gap:10px}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap;text-align:left}th,td{padding:12px;border-bottom:1px solid #e5eaf1}th{background:#edf3f9;font-size:12px;color:#50657a}.message{background:#e4f0fc;padding:13px;border-radius:8px;margin-bottom:20px}.login{max-width:460px;margin:8vh auto;padding:20px}.login form{display:grid}.login label{min-width:0}.login h1{color:#173b68}a{color:#245fa7}@media(max-width:760px){aside{position:static;width:auto}nav{display:flex;overflow:auto}nav a{white-space:nowrap}main{margin:0;padding:15px}.cards{grid-template-columns:repeat(2,1fr)}header{align-items:start}h1{font-size:23px}}@media print{aside,header,.actions,form,.no-print{display:none!important}main{margin:0;padding:0}section{border:0}}'''
def layout(body,u=None,page='',cs='',msg=''):
 nav=['dashboard','departments','courses','venues','users','registrations','scheduling','timetable','notices','settings','audit','password'] if u and u['role']=='admin' else ['timetable','notices','password']; links=''.join(f'<a class="{"active" if p==page else ""}" href="/?page={p}">{p.title()}</a>' for p in nav)
 wrap=('<aside><h1>ExamFlow</h1><p>EXAMINATION MANAGEMENT</p><nav>'+links+'</nav></aside><main><header><div><h1>'+esc(page.title())+'</h1><p class="muted">'+esc(u['name'])+' · '+esc(u['role'].title())+'</p></div>'+form(cs,'logout','','Sign out')+'</header>') if u else '<div class="login">'
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ExamFlow</title><style>'+CSS+'</style></head><body>'+wrap+('<div class="message" role="status">'+esc(msg)+'</div>' if msg else '')+body+('</main>' if u else '</div>')+'</body></html>'
class Handler(BaseHTTPRequestHandler):
 def send(self,body,status=200,headers=()):
  self.send_response(status); self.send_header('Content-Type','text/html; charset=utf-8'); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff'); self.send_header('X-Frame-Options','DENY'); self.send_header('Referrer-Policy','no-referrer'); self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
  for k,v in headers:self.send_header(k,v)
  self.end_headers(); self.wfile.write(body.encode())
 def cookie(self,token): return 'examflow='+token+'; Path=/; HttpOnly; SameSite=Strict'+('; Secure' if os.environ.get('EXAMFLOW_HTTPS')=='1' else '')
 def auth(self,c):
  jar=SimpleCookie(); jar.load(self.headers.get('Cookie','')); token=jar['examflow'].value if 'examflow' in jar else ''; u=c.execute('SELECT u.*,s.csrf,s.token FROM users u JOIN sessions s ON u.id=s.user WHERE s.token=? AND s.expires>unixepoch()',(token,)).fetchone(); return u
 def redirect(self,page='',msg='',headers=()):
  self.send('',303,[('Location','/?'+urlencode({'page':page,'msg':msg})),*headers])
 def do_GET(self):
  q=parse_qs(urlsplit(self.path).query); page=q.get('page',[''])[0]; msg=q.get('msg',[''])[0]
  with database() as c:
   u=self.auth(c)
   if not u:
    self.send(layout('<h1>ExamFlow</h1><p class="muted">Examination scheduling and management portal</p>'+panel('Sign in',form('','login',field('username')+field('password',t='password'),'Sign in')),msg=msg)); return
   cs=u['csrf']; page=page or ('dashboard' if u['role']=='admin' else 'timetable'); page='password' if u['must_change'] else page
   if page=='password': body=panel('Change your password',form(cs,'password',field('old','Current password','password')+field('password','New password (12+ characters)','password')))
   elif page=='timetable' or page=='export':
    data,stamp=published(c,u); term=q.get('q',[''])[0]; data=[r for r in data if term.casefold() in ' '.join(str(r[k]) for k in KEYS).casefold()]
    if page=='export':
     out=io.StringIO(); w=csv.writer(out); w.writerow(KEYS); w.writerows([["'"+str(r[k]) if str(r[k]).startswith(('=','+','-','@','\t','\r')) else r[k] for k in KEYS] for r in data]); self.send_response(200); self.send_header('Content-Type','text/csv; charset=utf-8'); self.send_header('Content-Disposition','attachment; filename="exam-timetable.csv"'); self.send_header('Cache-Control','no-store'); self.end_headers(); self.wfile.write(out.getvalue().encode()); return
    body=panel('Published examination timetable','<p class="muted">Publication: '+esc(stamp)+' (UTC)</p><form method="get" class="no-print">'+hidden('page','timetable')+field('q','Search timetable',v=term).replace('required ','')+'<button>Search</button><a class="btn" href="/?'+esc(urlencode({'page':'export','q':term}))+'">Export CSV</a></form><p class="muted no-print">Use your browser’s Print command to print this timetable.</p>'+table(data,KEYS))
   elif page=='notices' and u['role']!='admin': body=panel('Announcements',table(rows(c,'SELECT * FROM notices ORDER BY id DESC'),['message','stamp']))
   elif u['role']=='admin': body=admin_view(c,cs,page) or '<p>Page not found.</p>'
   else: body='<p>Access denied.</p>'
   self.send(layout(body,u,page,cs,msg))
 def do_POST(self):
  page=parse_qs(urlsplit(self.path).query).get('page',[''])[0]
  try:
   n=int(self.headers.get('Content-Length','0'))
   if not 0<n<=65536: self.send('Invalid request',400); return
   f={k:v[0] for k,v in parse_qs(self.rfile.read(n).decode(),keep_blank_values=True).items()}; a=f.get('action','')
   with database() as c:
    c.execute('BEGIN IMMEDIATE')
    if a=='login':
     u=c.execute('SELECT * FROM users WHERE username=?',(f.get('username','').strip(),)).fetchone()
     if not u or not check(f.get('password',''),u['password']): self.redirect(msg='Invalid username or password.'); return
     token=secrets.token_urlsafe(32); c.execute('DELETE FROM sessions WHERE expires<=unixepoch()'); c.execute('INSERT INTO sessions VALUES(?,?,?,unixepoch()+28800)',(token,u['id'],secrets.token_urlsafe(32))); c.commit(); self.redirect(headers=[('Set-Cookie',self.cookie(token))]); return
    u=self.auth(c)
    if not u or not hmac.compare_digest(f.get('csrf','').encode(),u['csrf'].encode()): self.send('Forbidden',403); return
    if a=='logout': c.execute('DELETE FROM sessions WHERE token=?',(u['token'],)); c.commit(); self.redirect(headers=[('Set-Cookie',self.cookie('')+'; Max-Age=0')]); return
    msg=mutate(c,u,a,f); c.execute('INSERT INTO audit(actor,action) VALUES(?,?)',(u['username'],a)); c.commit(); self.redirect(page,msg)
  except (ValueError,sqlite3.IntegrityError,KeyError) as e: self.redirect(page,'Cannot save: '+(str(e) if isinstance(e,ValueError) else 'Duplicate or linked record. Remove dependencies first.'))
  except Exception as e: print(repr(e),flush=True); self.send('Server error. Check the server log.',500)
if __name__=='__main__':
 init(); host=os.environ.get('EXAMFLOW_HOST','127.0.0.1'); port=int(os.environ.get('EXAMFLOW_PORT','8000')); print(f'ExamFlow running at http://{host}:{port}',flush=True); ThreadingHTTPServer((host,port),Handler).serve_forever()
