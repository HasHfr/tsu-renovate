"""Local test server for tsu-renovate.user.js.

Serves pages saved from e-learning.tsu.ge (in ../../pages, never committed) with the
userscript injected, and answers Moodle's AJAX calls with mock data.

    python3 -I dev/harness/server.py pages tsu-renovate.user.js
    then open http://127.0.0.1:8765/my/

Useful extra addresses:
    /?guest=1                   logged-out front page
    /login/index.php?error=1    login page showing a wrong-password message
    /my/?noevents=1             dashboard with no upcoming deadlines
    /my/#/check                 the self-check page

Sample files: set SAMPLES to a folder of .pdf/.docx/.xlsx/.pptx files (kept outside the
repository). They show up in an extra "Sample files" section of the course page.
DEMO=<folder> swaps in invented courses, people and lecture files (see demo.py), for screenshots.
SAVE_DIR=<folder> lets a test POST a file to /__save/<name> (used to check offline copies).
@resource libraries are downloaded once into dev/harness/.cache (not committed).
"""
import http.server, json, os, re, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PAGES, SCRIPT = sys.argv[1], sys.argv[2]
LANG = os.environ.get('PLANG', 'en')
PORT = int(os.environ.get('PORT', '8765'))
# DELAY=0.4 makes every page and data request take that many seconds, like a slow server
DELAY = float(os.environ.get('DELAY', '0'))
# KEEPJS=1 keeps Moodle's <script src> tags (as stand-ins) instead of removing them
KEEPJS = os.environ.get('KEEPJS') == '1'
now = int(time.time())
SAMPLES = os.environ.get('SAMPLES', '')
SAMPLE_FILES = sorted(f for f in os.listdir(SAMPLES) if not f.endswith('.csv')) if SAMPLES else []
SAMPLE_TYPE = {'pdf': 'pdf', 'docx': 'document', 'doc': 'document', 'xlsx': 'spreadsheet', 'xls': 'spreadsheet', 'pptx': 'powerpoint', 'ppt': 'powerpoint'}
CACHE = os.path.join(HERE, '.cache')
DEMO = os.environ.get('DEMO', '')
if DEMO:
    sys.path.insert(0, HERE)
    import demo
    demo.build_files(DEMO)
# Real course names in the saved pages, replaced in demo mode
REAL_COURSES = {'Basics of Programming_2026_Fall': 'Introduction to Programming_2026_Fall', 'Basics of Programming': 'Introduction to Programming',
                'Calculus for Computer Science': 'Mathematical Analysis I', 'IСT Literacy_2026': 'Physics I_2026', 'Tables_Illustrations_2026': 'Lab handouts',
                'English B2_2025_Spring': 'Academic Writing_2026_Fall', 'Georgian Literature_2026': 'საქართველოს ისტორია_2026'}


def resource(name):
    """Text of an @resource from the userscript header, downloaded once."""
    m = re.search(r'^// @resource\s+' + re.escape(name) + r'\s+(\S+)', open(SCRIPT, encoding='utf8').read(), re.M)
    if not m:
        return None
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, re.sub(r'[^\w.-]', '_', m.group(1)))
    if not os.path.exists(path):
        # Some CDNs refuse Python's default user agent
        r = urllib.request.urlopen(urllib.request.Request(m.group(1), headers={'User-Agent': 'Mozilla/5.0'}))
        open(path, 'wb').write(r.read())
    return open(path, 'rb').read()


def find(pred):
    names = [f for f in os.listdir(PAGES) if pred(f)]
    return names[0] if names else None


COURSE = find(lambda f: f.startswith('კურსი_') and 'Basics' in f)
QUIZ_VIEW = find(lambda f: f.startswith('Basics of Programming') and 'Workshop' in f)
QUIZ_REVIEW = find(lambda f: f.startswith('Workshop 1'))
CATALOG = find(lambda f: f.startswith('ყველა კურსი') and f.endswith('ge3.html'))


def page(name):
    html = open(os.path.join(PAGES, name), encoding='utf8').read()
    if KEEPJS:
        # Keep Moodle's script files as stand-ins served after DELAY, which note that they ran
        html = re.sub(r'(<script[^>]+src=["\'])[^"\']+(["\'])', lambda m: m.group(1) + '/__moodle.js?n=' + str(id(m)) + m.group(2), html)
    else:
        html = re.sub(r'<script[^>]+src=[^>]*>\s*</script>', '', html)
    # Anything the saved page would load (styles, fonts, images, frames) comes from this
    # server instead of the real site. Plain links stay as they are; nothing follows them.
    real = r'https?://(?:www\.)?(?:e-learning\.)?tsu\.ge'
    html = re.sub(r'(\b(?:src|srcset|data|poster|background)=["\']?)' + real, r'\1', html, flags=re.I)
    html = re.sub(r'(<link\b[^>]*\bhref=["\']?)' + real, r'\1', html, flags=re.I)
    html = re.sub(r'(url\(\s*["\']?)' + real, r'\1', html, flags=re.I)
    html = re.sub(r'(@import\s+["\'])' + real, r'\1', html, flags=re.I)
    inj = ('<script src="https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js"></script>'
           '<script src="/__shim.js"></script><script src="/__user.js"></script>')
    if DEMO:
        html = demo.scrub(html)
        for a, b in REAL_COURSES.items():
            html = html.replace(a, b)
    return re.sub(r'<head[^>]*>', lambda m: m.group(0) + inj, html, count=1)


# The signed-in user's id, read from the saved dashboard, so "my" chat messages line up
_m = re.search(r'"userId":(\d+)', open(os.path.join(PAGES, 'dashboard.html'), encoding='utf8').read())
ME = int(_m.group(1)) if _m else 2

MOCK = {
    'core_course_get_enrolled_courses_by_timeline_classification': {'courses': [
        {'id': 8222, 'fullname': 'Basics of Programming_2026_Fall', 'shortname': 'BoP', 'coursecategory': 'Computer Science', 'startdate': 0, 'enddate': 0, 'viewurl': 'x'},
        {'id': 3636, 'fullname': 'IСT Literacy_2026', 'shortname': 'ICT', 'coursecategory': 'Computer Science', 'startdate': 0, 'enddate': 0, 'viewurl': 'x'},
        {'id': 6256, 'fullname': 'Calculus', 'shortname': 'Calc', 'coursecategory': 'Mathematics', 'startdate': 0, 'enddate': 0, 'viewurl': 'x'},
        {'id': 9002, 'fullname': 'English B2_2025_Spring', 'shortname': 'Eng', 'coursecategory': 'Languages', 'startdate': 0, 'enddate': 0, 'viewurl': 'x'},
        {'id': 9003, 'fullname': 'Georgian Literature_2026', 'shortname': 'Geo', 'coursecategory': 'Humanities', 'startdate': 0, 'enddate': 0, 'viewurl': 'x'}], 'nextoffset': 5},
    'core_calendar_get_action_events_by_timesort': {'events': [
        {'id': 1, 'name': 'Workshop submission', 'activityname': 'Workshop: sorting algorithms', 'timesort': now + 86400 * 2, 'course': {'id': 8222, 'fullname': 'Basics of Programming_2026_Fall'}, 'url': '#', 'modulename': 'workshop', 'action': {'url': '#'}},
        {'id': 2, 'activityname': 'Homework 4: functions', 'timesort': now + 3600 * 5, 'course': {'id': 8222, 'fullname': 'Basics of Programming_2026_Fall'}, 'url': 'https://e-learning.tsu.ge/mod/assign/view.php?id=990002', 'modulename': 'assign'},
        {'id': 3, 'activityname': 'Essay draft', 'timesort': now - 86400, 'course': {'id': 9003, 'fullname': 'Georgian Literature_2026'}, 'url': '#', 'modulename': 'assign'},
        {'id': 4, 'activityname': 'Table exercises', 'timesort': now + 86400 * 9, 'course': {'id': 3636, 'fullname': 'ICT'}, 'url': '#', 'modulename': 'assign'}]},
    'message_popup_get_popup_notifications': {'unreadcount': 2, 'notifications': [
        {'id': 11, 'subject': 'New forum post in Basics of Programming: Midterm room change', 'contexturl': 'https://e-learning.tsu.ge/mod/forum/discuss.php?d=77', 'timecreated': now - 3600, 'read': False},
        {'id': 12, 'subject': 'Assignment graded: Homework 3', 'contexturl': '#', 'timecreated': now - 86400, 'read': False},
        {'id': 13, 'subject': 'Workshop phase switched to assessment', 'contexturl': '#', 'timecreated': now - 86400 * 3, 'read': True}]},
    'core_message_get_conversations': {'conversations': [
        {'id': 5, 'name': '', 'members': [{'id': 1, 'fullname': 'Nino Beridze'}], 'messages': [{'text': '<p>Hi! Are the slides for week 4 uploaded?</p>', 'timecreated': now - 7200}], 'unreadcount': 1},
        {'id': 6, 'name': '', 'members': [{'id': 3, 'fullname': 'Giorgi Kapanadze'}], 'messages': [{'text': '<p>Thanks, see you tomorrow</p>', 'timecreated': now - 86400 * 2}], 'unreadcount': 0}]},
    'core_message_get_unread_conversations_count': 1,
    'core_message_mark_notification_read': {'notificationid': 11},
    'core_message_mark_all_notifications_as_read': True,
}

if DEMO:
    MOCK.update(demo.mock())

HITS = {'course': 0}
SENT = []
TOUCHES = []  # times of session check-ins, read at /__touches


def act(cid, mod, name, ftype=None):
    icon = f'<img class="activityicon" src="/theme/image.php/adaptable/core/1/f/{ftype}?filtericon=1">' if ftype else ''
    return (f'<li class="activity activity-wrapper {mod} modtype_{mod}" data-for="cmitem" data-id="{cid}">'
            f'<div data-region="activity-card" data-activityname="{name}">{icon}<div class="activityname">'
            f'<a class="aalink" href="https://e-learning.tsu.ge/mod/{mod}/view.php?id={cid}"><span class="instancename">{name}</span></a>'
            f'</div></div></li>')


def extra_section():
    """Assignments and a workshop added to the saved course page. From the 2nd load on, two new files appear."""
    items = (act(990001, 'assign', 'Homework 3: loops') + act(990002, 'assign', 'Homework 4: functions')
             + act(990003, 'assign', 'Project proposal') + act(990010, 'workshop', 'Workshop: sorting algorithms'))
    if HITS['course'] >= 2:
        items += act(990100, 'resource', 'Lecture 13 slides', 'pdf') + act(990101, 'resource', 'Exam topics', 'pdf')
    out = (f'<li class="section course-section main" data-for="section" data-id="999" data-number="30" '
           f'data-sectionname="Assignments"><ul>{items}</ul></li>')
    if SAMPLE_FILES:
        office = ''.join(act(990200 + i, 'resource', f.rsplit('.', 1)[0] + ' (' + f.rsplit('.', 1)[-1] + ')', SAMPLE_TYPE.get(f.rsplit('.', 1)[-1].lower(), 'unknown'))
                         for i, f in enumerate(SAMPLE_FILES))
        out = (f'<li class="section course-section main" data-for="section" data-id="998" data-number="29" '
               f'data-sectionname="Sample files"><ul>{office}</ul></li>') + out
    return out


ASSIGN = {
    990001: ('submissionstatussubmitted', 'Submitted for grading', 'submissiongraded', 'Graded',
             '<div class="feedback"><h3>Feedback</h3><table class="generaltable"><tr><th>Grade</th><td>8.00 / 10.00</td></tr></table></div>'),
    990002: ('submissionstatusnew', 'No attempt', 'submissionnotgraded', 'Not graded', ''),
    990003: ('submissionstatusdraft', 'Draft (not submitted)', 'submissionnotgraded', 'Not graded', ''),
}


def assign_page(i):
    a = ASSIGN.get(i, ASSIGN[990002])
    return ('<html><body><div data-region="activity-dates" class="activity-dates"><div><strong>Opened:</strong> Monday, 1 December 2026</div>'
            '<div><strong>Due:</strong> Sunday, 20 December 2026, 11:59 PM</div></div>'
            f'<div class="submissionstatustable"><table class="generaltable"><tr><th>Submission status</th><td class="{a[0]} cell c1">{a[1]}</td></tr>'
            f'<tr><th>Grading status</th><td class="{a[2]} cell c1">{a[3]}</td></tr><tr><th>Time remaining</th><td>6 days</td></tr></table></div>{a[4]}</body></html>')


def assign_full(i, qs):
    """A whole assignment page: the saved site frame around Moodle 4.5's assignment markup."""
    U = 'https://e-learning.tsu.ge'
    a = ASSIGN.get(i, ASSIGN[990002])
    link = lambda area, name: (f'<li><div><div class="fileuploadsubmission"><img class="icon" src="/x.png"> <a target="_blank" href="{U}/pluginfile.php/55/{area}/7/'
                               f'{urllib.parse.quote(name)}?forcedownload=1">{name}</a></div><div class="fileuploadsubmissiontime">18 December 2026, 10:12 PM</div></div></li>')
    tree = lambda area, name: f'<div id="assign_files_tree{len(name)}"><ul>{link(area, name)}</ul></div>'
    btn = lambda act, label: (f'<div class="singlebutton"><form method="get" action="{U}/mod/assign/view.php"><input type="hidden" name="id" value="{i}">'
                              f'<input type="hidden" name="action" value="{act}"><button type="submit" class="btn btn-secondary">{label}</button></form></div>')
    row = lambda k, v, c='': f'<tr><th class="cell c0" scope="row">{k}</th><td class="{c} cell c1 lastcol">{v}</td></tr>'
    has = a[0] != 'submissionstatusnew'
    act = qs.get('action', ['view'])[0]
    if act in ('editsubmission', 'submit', 'removesubmissionconfirm'):
        nxt = {'editsubmission': 'savesubmission', 'submit': 'confirmsubmit', 'removesubmissionconfirm': 'removesubmission'}[act]
        inner = (f'<h2>Homework</h2><form class="mform" method="post" action="{U}/mod/assign/view.php"><input type="hidden" name="id" value="{i}">'
                 f'<input type="hidden" name="action" value="{nxt}"><div class="form-group row fitem"><div class="col-md-3">Online text</div><div class="col-md-9"><textarea class="form-control" rows="6"></textarea></div></div>'
                 '<div class="form-group row fitem"><div class="col-md-3">File submissions</div><div class="col-md-9"><div class="filemanager"><div class="fp-content">You can drag and drop files here to add them.</div></div></div></div>'
                 '<input type="submit" class="btn btn-primary" value="Save changes"> <input type="submit" class="btn btn-secondary" value="Cancel"></form>')
    elif 'teacher' in qs:
        inner = f'<div class="gradingsummary"><a class="btn" href="{U}/mod/assign/view.php?id={i}&action=grading">View all submissions</a></div>'
    else:
        inner = ('<span id="user-notifications">' + ('<div class="alert alert-success">Submission saved.<button>×</button></div>' if 'saved' in qs else '') + '</span>'
                 '<div data-region="activity-dates" class="activity-dates"><div><strong>Opened:</strong> Monday, 1 December 2026, 12:00 AM</div><div><strong>Due:</strong> Sunday, 27 December 2026, 11:59 PM</div></div>'
                 '<div id="intro" class="activity-description"><div class="no-overflow"><p>Write a program that reads a list of numbers and prints them <strong>sorted</strong>.</p><ul><li>Use functions</li><li>No built-in sort</li></ul><pre>def sort(xs):\n    ...</pre></div>'
                 + tree('mod_assign/introattachment', 'Homework 4 instructions.pdf') + '</div>'
                 + ('' if a[0] == 'submissionstatussubmitted' else btn('editsubmission', 'Edit submission' if has else 'Add submission'))
                 + (btn('submit', 'Submit assignment') + btn('removesubmissionconfirm', 'Remove submission') if a[0] == 'submissionstatusdraft' else '')
                 + '<div class="submissionstatustable"><h3>Submission status</h3><div class="box boxaligncenter submissionsummarytable"><table class="generaltable table-bordered"><tbody>'
                 + row('Submission status', a[1], a[0]) + row('Grading status', a[3], a[2]) + row('Time remaining', '3 days 2 hours')
                 + (row('Last modified', 'Friday, 18 December 2026, 10:12 PM') + row('File submissions', tree('assignsubmission_file/submission_files', 'my-homework.pdf'))
                    + row('Online text', '<div class="box plugincontentsummary summary_assignsubmission_onlinetext_7"><a class="expandsummaryicon" href="#">+</a><p>I used insertion...</p></div>'
                          '<div class="box plugincontentfull hidefull full_assignsubmission_onlinetext_7"><p>I used insertion sort because the lists are short. The full text ends here.</p></div>') if has else '')
                 + row('Submission comments', '<div class="mdl-left"><a class="comment-link" href="#"><span>Comments (2)</span></a></div>')
                 + '</tbody></table></div></div>')
        if a[2] == 'submissiongraded':
            inner += ('<div class="feedback"><h3>Feedback</h3><div class="box feedbacktable"><table class="generaltable"><tbody>' + row('Grade', '8.00 / 10.00') + row('Graded on', 'Saturday, 19 December 2026, 1:00 PM')
                      + row('Graded by', f'<a href="{U}/user/view.php?id=5"><img src="/x.png" class="userpicture"></a> <a href="{U}/user/view.php?id=5">Nino Beridze</a>')
                      + row('Feedback comments', '<p>Good work. Handle the <em>empty list</em> too.</p>') + row('Feedback files', tree('assignfeedback_file/feedback_files', 'notes.pdf')) + '</tbody></table></div></div>')
    html = page(QUIZ_VIEW).replace('mod-quiz', 'mod-assign')
    html = re.sub(r'<title>.*?</title>', '<title>Introduction to Programming: Homework 4_reading files | e-learning.tsu.ge</title>', html, count=1, flags=re.S)
    m = re.search(r'<section[^>]*id="region-main"[^>]*>', html)
    return html[:m.end()] + inner + html[html.index('</section>', m.end()):]


WORKSHOP = ('<html><body><div data-region="activity-dates"><div><strong>Submissions deadline:</strong> Tuesday, 15 December 2026</div></div>'
            '<div class="userplan"><dl><dt class="phase10">Setup phase</dt><dd class="phase10"><ul class="tasks"><li class="info">Workshop description</li></ul></dd>'
            '<dt class="phase20">Submission phase</dt><dd class="phase20"><ul class="tasks"><li class="completed">Submit your work</li></ul></dd>'
            '<dt class="phase30 active"><span class="phasetitle">Assessment phase</span></dt><dd class="phase30"><ul class="tasks">'
            '<li class="completed">Submit your work</li><li class="todo">Assess peers (pending: 2 of 3)</li><li class="info">Total submissions: 24</li>'
            '</ul></dd></dl></div></body></html>')

THREAD = ('<html><body><h3 class="discussionname">Midterm moved to room 204</h3>'
          '<article class="forum-post-container" data-region="post"><div data-region-content="forum-post-core"><header>'
          '<a href="/user/view.php?id=5">Nino Beridze</a><time datetime="2026-12-10T10:00:00Z">10 Dec</time></header>'
          '<h4 data-region-content="forum-post-core-subject">Midterm moved to room 204</h4><div class="post-content-container">'
          '<p>Hello everyone,</p><p>The midterm on <strong>Thursday</strong> is moved to room 204, building 1. Bring your student ID.</p>'
          '<ul><li>Start: 10:00</li><li>Duration: 90 minutes</li></ul></div></div><a href="/mod/forum/post.php?reply=501">Reply</a>'
          '<div data-region="replies"><article class="forum-post-container" data-region="post"><div data-region-content="forum-post-core"><header>'
          '<a href="/user/view.php?id=9">Giorgi Kapanadze</a><time datetime="2026-12-10T12:30:00Z">10 Dec</time></header>'
          '<h4 data-region-content="forum-post-core-subject">Re: Midterm moved to room 204</h4><div class="post-content-container">'
          '<p>Will the exam include week 10 topics?</p></div></div></article></div></article></body></html>')

FORUM = ('<html><body><table><tr class="discussion"><th><a href="/mod/forum/discuss.php?d=77">Midterm moved to room 204</a></th>'
         '<td><time datetime="2026-12-10T10:00:00Z"></time></td></tr><tr><th><a href="/mod/forum/discuss.php?d=78">Week 12 slides are up</a></th></tr></table></body></html>')

CATALOG_COURSES = ['2026_computer architecture and organization', 'Basics of Programming_2026_Fall', 'Data Structures_2026_Fall_eng',
                   'Ethical Hacking', 'Functional_Programing_2026']


def catalog_courses(p, qs):
    cid = qs.get('categoryid', ['0'])[0]
    names = list(CATALOG_COURSES)
    if p == '/course/search.php':
        q = qs.get('search', qs.get('q', ['']))[0].lower()
        names = [n for n in names + ['Calculus for Computer Science', 'DevOps', 'Compilers'] if q in n.lower()]
    ids = {'Basics of Programming_2026_Fall': 8222}
    boxes = ''.join(
        f'<div class="coursebox clearfix" data-courseid="{ids.get(n, 7000 + i)}" data-type="1"><div class="info"><h3 class="coursename">'
        f'<a class="aalink" href="https://e-learning.tsu.ge/course/view.php?id={ids.get(n, 7000 + i)}">{n}</a></h3>'
        '<div class="enrolmenticons"><i class="icon fa fa-sign-in" title="Self enrolment"></i></div></div><div class="content">'
        '<ul class="teachers"><li>Lecturer: <a href="#">Nino Beridze</a></li></ul>'
        + ('<div class="coursecat">Category: <a href="#">Autumn semester</a></div>' if p == '/course/search.php' else '')
        + '</div></div>' for i, n in enumerate(names))
    if cid not in ('427', '236', '0') and p != '/course/search.php':
        boxes = ''
    return '<html><body><div role="main">' + boxes + '</div></body></html>'


class H(http.server.BaseHTTPRequestHandler):
    def send(self, code, body, ctype='text/html; charset=utf-8', extra=None):
        b = body if isinstance(body, bytes) else body.encode('utf8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(b)))
        self.send_header('Cache-Control', 'no-store')
        if ctype.startswith('text/html'):
            # Second guard: the browser refuses to contact anything but this server and the
            # script's own libraries, so a test can never reach the real site
            self.send_header('Content-Security-Policy', "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: "
                             'https://cdn.jsdelivr.net https://cdn.sheetjs.com https://fonts.googleapis.com https://fonts.gstatic.com')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if DELAY and not self.path.startswith('/__'):
            time.sleep(DELAY)
        u = urllib.parse.urlparse(self.path)
        p, qs = u.path, urllib.parse.parse_qs(u.query)
        if p == '/__moodle.js':
            time.sleep(DELAY)
            return self.send(200, '(window.__moodleRan = window.__moodleRan || []).push(Math.round(performance.now()));', 'text/javascript')
        if p == '/__touches':
            return self.send(200, json.dumps(TOUCHES), 'application/json')
        if p == '/__shim.js':
            return self.send(200, open(os.path.join(HERE, 'shim.js'), encoding='utf8').read(), 'text/javascript')
        if p.startswith('/__res/'):
            data = resource(urllib.parse.unquote(p[7:]))
            return self.send(200, data, 'text/javascript; charset=utf-8') if data else self.send(404, 'no such resource')
        if p == '/__user.js':
            return self.send(200, open(SCRIPT, encoding='utf8').read(), 'text/javascript; charset=utf-8')
        if p in ('/course/index.php', '/course/search.php'):
            if qs.get('browse') == ['courses'] or p == '/course/search.php':
                return self.send(200, catalog_courses(p, qs))
            return self.send(200, page(CATALOG))
        if p in ('/', '/index.php'):
            return self.send(200, page('home_logged_out.html' if 'guest' in qs else 'home.html'))
        if p == '/login/index.php':
            html = page('login_page.html')
            if 'error' in qs:
                html = html.replace('<form class="login-form"', '<div class="loginerrors"><div class="alert alert-danger" id="loginerrormessage" role="alert">'
                                    'Invalid login, please try again</div></div><form class="login-form"', 1)
            return self.send(200, html)
        if p in ('/my/', '/my', '/my/index.php'):
            html = page('dashboard-en.html' if LANG == 'en' else 'dashboard.html')
            if 'nottaken' in u.query:
                # A dashboard the script won't take over (looks logged out): tests putting Moodle back
                html = re.sub(r'(<body\b[^>]*\bclass="[^"]*?)\bloggedin\b', r'\1notloggedin', html, count=1)
            return self.send(200, html)
        if p == '/my/courses.php':
            return self.send(200, page('courses.html'))
        if p == '/course/view.php':
            HITS['course'] += 1
            if DEMO:
                cid = int(qs.get('id', ['7101'])[0])
                html = page(COURSE)
                html = html.replace('Introduction to Programming_2026_Fall', demo.course_name(cid)).replace('course-8222', f'course-{cid}')
                a = html.find('<ul class="topics"')
                b, depth = a, 0
                for m in re.finditer(r'<(/?)ul\b', html[a:]):
                    depth += -1 if m.group(1) else 1
                    if depth == 0:
                        b = a + m.end() + html[a + m.end():].find('>') + 1
                        break
                return self.send(200, html[:a] + demo.course_html(cid) + html[b:])
            if qs.get('id', [''])[0] == '6256':
                return self.send(200, page('calculus.html'))
            html = page(COURSE)
            html = re.sub(r'(<li[^>]*data-for="section")', lambda m: extra_section() + m.group(1), html, count=1)
            return self.send(200, html)
        if p == '/mod/assign/view.php':
            return self.send(200, assign_full(int(qs['id'][0]), qs))
        if p == '/mod/workshop/view.php':
            return self.send(200, WORKSHOP)
        if p in ('/mod/quiz/view.php', '/mod/quiz/attempt.php'):
            return self.send(200, page(QUIZ_VIEW))
        if p == '/mod/quiz/review.php':
            return self.send(200, page(QUIZ_REVIEW))
        if p == '/mod/forum/discuss.php':
            return self.send(200, THREAD)
        if p == '/mod/forum/view.php':
            return self.send(200, FORUM)
        if p == '/mod/folder/view.php':
            return self.send(200, page('folder.html'))
        if p == '/mod/resource/view.php':
            rid = int(qs['id'][0])
            if DEMO and rid in demo.FILES:
                self.send_response(303)
                self.send_header('Location', f'/pluginfile.php/{rid}/mod_resource/content/1/' + urllib.parse.quote(demo.FILES[rid][0]))
                self.end_headers()
                return
            fname = SAMPLE_FILES[rid - 990200] if 0 <= rid - 990200 < len(SAMPLE_FILES) else 'Lecture ' + str(rid) + '.pdf'
            self.send_response(303)
            self.send_header('Location', '/pluginfile.php/1/mod_resource/content/1/' + urllib.parse.quote(fname))
            self.end_headers()
            return
        if p.startswith('/pluginfile.php'):
            fname = urllib.parse.unquote(p.rsplit('/', 1)[-1])
            m = re.match(r'/pluginfile\.php/(\d+)/', p)
            if DEMO and m and int(m.group(1)) in demo.FILES:
                return self.send(200, open(os.path.join(DEMO, m.group(1) + '.pdf'), 'rb').read(), 'application/pdf',
                                 {'Content-Disposition': "inline; filename*=UTF-8''" + urllib.parse.quote(fname)})
            if fname in SAMPLE_FILES:
                return self.send(200, open(os.path.join(SAMPLES, fname), 'rb').read(), 'application/octet-stream',
                                 {'Content-Disposition': "inline; filename*=UTF-8''" + urllib.parse.quote(fname)})
            return self.send(200, b'%PDF-1.4 fake ' + p.encode(), 'application/pdf')
        return self.send(404, 'not found')

    def do_POST(self):
        if DELAY and not self.path.startswith('/__'):
            time.sleep(DELAY)
        n = int(self.headers.get('Content-Length', 0))
        if self.path.startswith('/__save/'):
            # Dev only: lets a test write a downloaded file (an offline copy) into SAVE_DIR
            folder = os.environ.get('SAVE_DIR')
            name = os.path.basename(urllib.parse.unquote(self.path[8:]))
            if not folder or not name:
                return self.send(403, 'set SAVE_DIR')
            with open(os.path.join(folder, name), 'wb') as f:
                left = n
                while left:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            return self.send(200, 'saved')
        body = json.loads(self.rfile.read(n))
        m = body[0]['methodname']
        reply = lambda data: self.send(200, json.dumps([{'error': False, 'data': data}]), 'application/json')
        if m == 'core_calendar_get_action_events_by_timesort' and 'noevents' in self.headers.get('Referer', ''):
            return reply({'events': []})
        if m == 'core_session_touch':
            # ?loggedout in the page address: answer like Moodle does for an ended session;
            # ?hiccup: a server error page instead of JSON
            ref = self.headers.get('Referer', '')
            TOUCHES.append(int(time.time()))
            if 'hiccup' in ref:
                return self.send(500, '<html>Server error</html>')
            if 'loggedout' in ref:
                return self.send(200, json.dumps([{'error': True, 'exception': {'message': 'Login required', 'errorcode': 'servicerequireslogin'}}]), 'application/json')
            return reply(True)
        if m == 'core_message_get_conversation_messages':
            msgs = [{'id': 1, 'useridfrom': 1, 'text': '<p>Hi! Are the slides for week 4 uploaded?</p>', 'timecreated': now - 86400 - 3600},
                    {'id': 2, 'useridfrom': ME, 'text': '<p>Yes, they are in the Week 4 folder.<br>Also the lab sheet.</p>', 'timecreated': now - 86400 - 3000},
                    {'id': 3, 'useridfrom': 1, 'text': '<p>Thanks! One more thing: is the homework due Sunday?</p>', 'timecreated': now - 7200}] + SENT
            return reply({'id': 5, 'members': [{'id': 1, 'fullname': 'Nino Beridze'}, {'id': ME, 'fullname': 'You'}], 'messages': list(reversed(msgs))})
        if m == 'core_message_send_messages_to_conversation':
            for x in body[0]['args']['messages']:
                SENT.append({'id': 100 + len(SENT), 'useridfrom': ME, 'text': x['text'], 'timecreated': int(time.time())})
            return reply([{'id': 100}])
        return reply(MOCK.get(m, {}))

    def log_message(self, *a):
        pass


print(f'Serving on http://127.0.0.1:{PORT}/my/', flush=True)
http.server.ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
