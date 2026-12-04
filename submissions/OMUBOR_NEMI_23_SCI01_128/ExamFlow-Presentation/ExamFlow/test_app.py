import tempfile, pathlib, unittest
from unittest.mock import patch
import app
class Tests(unittest.TestCase):
 def test_workflow(self):
  with tempfile.TemporaryDirectory() as tmp, patch.dict('os.environ', {'EXAMFLOW_ADMIN_PASSWORD':'TemporaryTest123!'}):
   with patch.object(app, 'DB', pathlib.Path(tmp)/'test.db'):
    app.init()
    self.exercise_workflow()

 def exercise_workflow(self):
  with app.database() as c:
   u=c.execute('SELECT * FROM users').fetchone(); self.assertTrue(app.check('TemporaryTest123!',u['password'])); c.execute('UPDATE users SET must_change=0'); u=c.execute('SELECT * FROM users').fetchone()
   def m(a,**f): return app.mutate(c,u,a,{k:str(v) for k,v in f.items()})
   m('department',name='Computing'); m('department',name='Mathematics'); m('course',id=0,code='CSC101',name='Programming',department=1,level=100,expected=20); m('course',id=0,code='MTH101',name='Mathematics',department=2,level=100,expected=20)
   m('venue',id=0,name='Hall A',capacity=30); m('venue',id=0,name='Hall B',capacity=30)
   for name,role in [('student','student'),('staff1','invigilator'),('staff2','invigilator')]: m('user',username=name,name=name,role=role,password='TemporaryTest123!')
   m('register',student=2,course=1); m('register',student=2,course=2)
   m('exam',id=0,course=1,venue=1,staff=3,day='2026-12-14',slot=app.SLOTS[0])
   with self.assertRaisesRegex(ValueError,'Student examination clash'): m('exam',id=0,course=2,venue=2,staff=4,day='2026-12-14',slot=app.SLOTS[0])
   self.assertEqual(m('generate'),'All courses scheduled.'); self.assertEqual(len(app.exams(c)),2)
   exam=app.exams(c)[-1]
   m('exam',id=exam['id'],course=exam['course'],venue=exam['venue'],staff=4,day=exam['day'],slot=exam['slot'])
   m('publish'); self.assertEqual(len(app.published(c,c.execute('SELECT * FROM users WHERE id=2').fetchone())[0]),2)
   published_staff=max(exam['staff'] for exam in app.published(c,u)[0])
   m('clear')
   m('delete',kind='users',id=4)
   m('user',username='replacement',name='Replacement',role='invigilator',password='  TemporaryTest123!  ')
   replacement=c.execute("SELECT * FROM users WHERE username='replacement'").fetchone()
   self.assertGreater(replacement['id'],published_staff)
   self.assertEqual(app.published(c,replacement)[0],[])
   self.assertTrue(app.check('  TemporaryTest123!  ',replacement['password']))
   app.mutate(c,replacement,'password',{'old':'  TemporaryTest123!  ','password':' NewPassword123! '})
   self.assertTrue(app.check(' NewPassword123! ',c.execute('SELECT password FROM users WHERE id=?',(replacement['id'],)).fetchone()[0]))
   with self.assertRaises(ValueError): app.mutate(c,c.execute('SELECT * FROM users WHERE id=2').fetchone(),'clear',{})
   for page in ['dashboard','departments','courses','venues','users','registrations','scheduling','settings','notices','audit']: self.assertTrue(app.admin_view(c,'test',page))
if __name__=='__main__': unittest.main()
