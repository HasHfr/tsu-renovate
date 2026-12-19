"""Demo data for screenshots: invented courses, people and files.

Used by server.py when DEMO=<folder> is set. Nothing here comes from a real course.
The saved pages still provide the page shell, so names found in them are swapped for
invented ones as the pages are served.

    DEMO=/some/folder python3 -I dev/harness/server.py pages tsu-renovate.user.js

The first run writes the lecture files into that folder as PDFs (needs LibreOffice).
"""
import html as _html
import os
import re
import subprocess
import time

now = int(time.time())

# Weekly sections like the site's own: "15 September - 21 September"
MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']


def weeks(n):
    t = time.mktime((2026, 9, 14, 12, 0, 0, 0, 0, -1))
    out = []
    for i in range(n):
        a = time.localtime(t + i * 7 * 86400)
        b = time.localtime(t + (i * 7 + 6) * 86400)
        out.append(f'{a.tm_mday} {MONTHS[a.tm_mon - 1]} - {b.tm_mday} {MONTHS[b.tm_mon - 1]}')
    return out


PROG = ['Variables and data types', 'Conditions', 'Loops', 'Functions', 'Arrays', 'Strings', 'Vectors', 'Reading and writing files',
        'Structures', 'Pointers', 'Dynamic memory', 'Recursion', 'Sorting and searching', 'Review for the final exam']
MATH = [('1.1', 'Functions and their graphs', 19, '1, 3, 5--12, 27'), ('1.3', 'New functions from old', 42, '2, 4, 9, 15, 31'),
        ('2.2', 'The limit of a function', 92, '4--10, 23'), ('2.3', 'Limit laws', 102, '1, 3, 11--18'), ('2.5', 'Continuity', 124, '3, 5, 17, 21, 39'),
        ('2.7', 'Derivatives and rates of change', 150, '5, 7, 13--16'), ('3.1', 'Derivatives of polynomials', 181, '3--20, 33'),
        ('3.2', 'Product and quotient rules', 189, '1--12'), ('3.4', 'The chain rule', 205, '7--30, 45'), ('3.5', 'Implicit differentiation', 215, '5--14, 25'),
        ('4.1', 'Maximum and minimum values', 285, '3, 15--22, 47'), ('4.3', 'Derivatives and the shape of a graph', 301, '9--16'),
        ('4.4', 'Indeterminate forms', 312, '7--40'), ('4.7', 'Optimization problems', 336, '3--11')]
PHYS = ['Measurement and units', 'Motion in one dimension', 'Vectors', 'Motion in two dimensions', 'Newton’s laws', 'Friction and circular motion',
        'Work and energy', 'Conservation of energy', 'Momentum', 'Rotation', 'Gravitation', 'Oscillations', 'Waves', 'Review']
GEO = ['კოლხეთი და იბერია', 'ქრისტიანობის გავრცელება', 'ვახტანგ გორგასალი', 'არაბთა ბატონობა', 'ქართული სამეფოს გაერთიანება',
       'დავით აღმაშენებელი', 'თამარის ეპოქა', 'მონღოლთა შემოსევები', 'გიორგი ბრწყინვალე', 'სამეფო-სამთავროები',
       'ერეკლე II', 'რუსეთის იმპერიის შემადგენლობაში', 'დამოუკიდებლობა 1918', 'საბჭოთა პერიოდი']
GEO_WEEKS = ['კვირა ' + str(i + 1) for i in range(14)]
WRIT = ['What academic writing is', 'Reading critically', 'Building a thesis', 'Paragraph structure', 'Using sources', 'Citing and referencing',
        'Argument and counter-argument', 'Writing introductions', 'Writing conclusions', 'Editing your own work', 'Peer review', 'Final essay workshop']

COURSES = [
    {'id': 7101, 'fullname': 'Introduction to Programming_2026_Fall', 'shortname': 'IP', 'coursecategory': 'Computer Science'},
    {'id': 7102, 'fullname': 'Mathematical Analysis I_2026_Fall', 'shortname': 'MA1', 'coursecategory': 'Mathematics'},
    {'id': 7103, 'fullname': 'Physics I_2026', 'shortname': 'PH1', 'coursecategory': 'Physics'},
    {'id': 7104, 'fullname': 'Academic Writing_2026_Fall', 'shortname': 'AW', 'coursecategory': 'Languages'},
    {'id': 7105, 'fullname': 'საქართველოს ისტორია_2026', 'shortname': 'HG', 'coursecategory': 'Humanities'},
]
PEOPLE = ['Mariam G.', 'Luka T.', 'Ana K.', 'Saba M.', 'Elene D.']

FILES = {}   # cmid -> (file name, text)
ITEMS = {}   # cmid -> (course, name, mod)


def para(topic, kind):
    """A few plain sentences, so search-inside-files has something real to find."""
    special = {
        'Recursion': 'A recursive function calls itself on a smaller version of the same problem. Every recursive function needs a base case '
                     'that stops the calls, for example factorial(0) = 1. Without a base case the program runs out of stack memory. '
                     'Compare recursion with a loop: the loop keeps its state in variables, recursion keeps it on the call stack.',
        'Functions': 'A function has a name, parameters and a return type. Pass small values by value and large objects by reference. '
                     'A function that returns nothing has the return type void. Split long programs into short functions that do one job.',
        'Arrays': 'An array stores many values of the same type next to each other in memory. The first element has index 0. '
                  'Reading past the last element is a common bug: check the size before you loop.',
        'Newton’s laws': 'The first law: a body keeps its velocity unless a net force acts on it. The second law: F = m a. '
                         'The third law: forces come in pairs of equal size and opposite direction. Draw a free-body diagram before writing equations.',
        'The chain rule': 'If y = f(g(x)), then dy/dx = f′(g(x)) · g′(x). Differentiate the outer function, keep the inner one, then multiply '
                          'by the derivative of the inner function.',
        'დავით აღმაშენებელი': 'დავით IV აღმაშენებელმა 1121 წელს დიდგორის ბრძოლაში დაამარცხა სელჩუკები. მან ჩაატარა საეკლესიო რეფორმა '
                              'და დააარსა გელათის აკადემია. 1122 წელს თბილისი სამეფოს დედაქალაქი გახდა.',
        'თამარის ეპოქა': 'თამარის მეფობა ქართული კულტურის ოქროს ხანად ითვლება. ამ დროს შეიქმნა შოთა რუსთაველის "ვეფხისტყაოსანი". '
                         'ბასიანის ბრძოლაში ქართველებმა გაიმარჯვეს.',
    }
    if topic in special:
        return special[topic]
    if kind == 'ka':
        return f'ლექციის თემა: {topic}. ძირითადი ცნებები, თარიღები და წყაროები. წაიკითხეთ სახელმძღვანელოს შესაბამისი თავი და მოამზადეთ კითხვები სემინარისთვის.'
    return (f'This lecture covers {topic.lower()}. Read the slides before the lab, try every example yourself, '
            f'and bring questions to the seminar. Key terms are listed at the end of these notes.')


def act(cid, mod, name, ftype=None, desc=''):
    ITEMS[cid] = name
    icon = f'<img class="activityicon" src="/theme/image.php/adaptable/core/1/f/{ftype}?filtericon=1">' if ftype else ''
    d = (f'<div class="activity-altcontent text-break activity-description"><div class="no-overflow">'
         + ''.join(f'<p>{_html.escape(x)}</p>' for x in desc.split('\n')) + '</div></div>') if desc else ''
    return (f'<li class="activity activity-wrapper {mod} modtype_{mod}" data-for="cmitem" data-id="{cid}">'
            f'<div data-region="activity-card" data-activityname="{_html.escape(name)}">{icon}<div class="activityname">'
            f'<a class="aalink" href="https://e-learning.tsu.ge/mod/{mod}/view.php?id={cid}"><span class="instancename">{_html.escape(name)}</span></a>'
            f'</div>{d}</div></li>')


def label(cid, text):
    return (f'<li class="activity activity-wrapper label modtype_label" data-for="cmitem" data-id="{cid}">'
            f'<div class="activity-altcontent">' + ''.join(f'<p>{_html.escape(x)}</p>' for x in text.split('\n')) + '</div></li>')


def section(i, name, items):
    return (f'<li class="section course-section main" data-for="section" data-id="{i}" data-number="{i}" '
            f'data-sectionname="{_html.escape(name)}"><ul>{"".join(items)}</ul></li>')


def pdf(cid, name, text):
    FILES[cid] = (re.sub(r'[\\/:*?"<>|]', '', name) + '.pdf', name + '\n\n' + text)
    return act(cid, 'resource', name, 'pdf')


def course_html(cid):
    """The <ul> of sections for one demo course."""
    base = cid * 1000
    secs = []
    if cid == 7101:
        secs.append(section(0, 'General', [
            act(base + 1, 'forum', 'Announcements'),
            label(base + 2, 'Lectures: Monday 10:00–11:50, room 107\nLabs: Wednesday 14:00–15:50, computer lab 3'),
            pdf(base + 3, 'Syllabus', 'Course goals, grading: labs 20%, homework 20%, midterm 25%, final 35%. ' + para('Functions', 'en'))]))
        for i, (w, topic) in enumerate(zip(weeks(14), PROG)):
            n = i + 1
            items = [pdf(base + 100 + n, f'Lecture {n}: {topic}', para(topic, 'en')),
                     pdf(base + 200 + n, f'Lab {n}: {topic} practice', 'Practice tasks. ' + para(topic, 'en'))]
            if n % 3 == 0:
                items.append(act(base + 300 + n, 'assign', f'Homework {n // 3}: {topic.lower()}'))
            if n in (6, 12):
                items.append(act(base + 400 + n, 'quiz', f'Quiz {n // 6}'))
            secs.append(section(n, w, items))
    elif cid == 7102:
        secs.append(section(0, 'General', [act(base + 1, 'forum', 'Announcements'),
                                           label(base + 2, 'Lecture: Tuesday 12:00–13:50, room 214\nPractice: Thursday 10:00–11:50, room 214')]))
        for i, (w, (num, title, page, nums)) in enumerate(zip(weeks(14), MATH)):
            secs.append(section(i + 1, w, [act(base + 100 + i, 'resource', f'Section {num}. {title}', 'pdf',
                                                desc=f'Homework: Page {page} N {nums}')]))
            FILES[base + 100 + i] = (f'Section {num}. {title}.pdf', f'Section {num}. {title}\n\n' + para(title, 'en'))
    elif cid == 7103:
        secs.append(section(0, 'General', [act(base + 1, 'forum', 'Announcements'), pdf(base + 3, 'Course outline', para('Newton’s laws', 'en'))]))
        for i, (w, topic) in enumerate(zip(weeks(14), PHYS)):
            items = [pdf(base + 100 + i, f'Lecture {i + 1}: {topic}', para(topic, 'en'))]
            if i % 4 == 2:
                items.append(act(base + 300 + i, 'assign', f'Lab report {i // 4 + 1}'))
            secs.append(section(i + 1, w, items))
    elif cid == 7104:
        secs.append(section(0, 'General', [act(base + 1, 'forum', 'Announcements')]))
        for i, (w, topic) in enumerate(zip(weeks(12), WRIT)):
            items = [pdf(base + 100 + i, f'Week {i + 1}: {topic}', para(topic, 'en'))]
            if i == 5:
                items.append(act(base + 300, 'assign', 'Essay draft'))
            secs.append(section(i + 1, w, items))
    else:
        secs.append(section(0, 'ზოგადი', [act(base + 1, 'forum', 'სიახლეები'), label(base + 2, 'ლექცია: პარასკევი 12:00–13:50, აუდიტორია 101')]))
        for i, (w, topic) in enumerate(zip(GEO_WEEKS, GEO)):
            secs.append(section(i + 1, w, [pdf(base + 100 + i, f'ლექცია {i + 1}: {topic}', para(topic, 'ka'))]))
    return '<ul class="topics">' + ''.join(secs) + '</ul>'


for _c in COURSES:
    course_html(_c['id'])   # fills FILES and ITEMS up front


def course_name(cid):
    return next((c['fullname'] for c in COURSES if c['id'] == cid), 'Course')


def mock():
    ev = lambda i, name, mod, cid, cmid, dt: {'id': i, 'activityname': name, 'timesort': now + dt, 'modulename': mod,
                                              'course': {'id': cid, 'fullname': course_name(cid)},
                                              'url': f'https://e-learning.tsu.ge/mod/{mod}/view.php?id={cmid}', 'action': {'url': '#'}}
    return {
        'core_course_get_enrolled_courses_by_timeline_classification': {'courses': [
            dict(c, startdate=0, enddate=0, viewurl='x') for c in COURSES], 'nextoffset': len(COURSES)},
        'core_calendar_get_action_events_by_timesort': {'events': [
            ev(1, 'Homework 4: reading and writing files', 'assign', 7101, 7101312, 3600 * 6),
            ev(2, 'Lab report 3', 'assign', 7103, 7103310, 86400 * 2),
            ev(3, 'Essay draft', 'assign', 7104, 7104300, -86400),
            ev(4, 'Quiz 2', 'quiz', 7101, 7101412, 86400 * 5)]},
        'message_popup_get_popup_notifications': {'unreadcount': 2, 'notifications': [
            {'id': 11, 'subject': 'New forum post in Introduction to Programming: Midterm room change', 'contexturl': 'https://e-learning.tsu.ge/mod/forum/discuss.php?d=77', 'timecreated': now - 3600, 'read': False},
            {'id': 12, 'subject': 'Assignment graded: Homework 3', 'contexturl': '#', 'timecreated': now - 86400, 'read': False},
            {'id': 13, 'subject': 'New file in Physics I: Lecture 13', 'contexturl': '#', 'timecreated': now - 86400 * 3, 'read': True}]},
        'core_message_get_conversations': {'conversations': [
            {'id': 5, 'name': '', 'members': [{'id': 1, 'fullname': PEOPLE[0]}], 'messages': [{'text': '<p>Hi! Did you finish lab 12?</p>', 'timecreated': now - 7200}], 'unreadcount': 1},
            {'id': 6, 'name': '', 'members': [{'id': 3, 'fullname': PEOPLE[1]}], 'messages': [{'text': '<p>Thanks, see you tomorrow</p>', 'timecreated': now - 86400 * 2}], 'unreadcount': 0}]},
        'core_message_get_unread_conversations_count': 1,
    }


NAME_RES = [r'(?:userinitials|userpicture)[^>]*?(?:title|alt)="([^"]+)"', r'<a[^>]+user/(?:view|profile)\.php[^>]*>([^<]{3,60})</a>']


def scrub(html):
    """Swap every person's name found in a saved page for an invented one."""
    found = []
    for rx in NAME_RES:
        for m in re.finditer(rx, html):
            n = _html.unescape(m.group(1)).strip()
            if n and n not in found:
                found.append(n)
    for i, n in enumerate(found):
        new = 'Student' if i == 0 and 'userinitials' in html[:html.find(n) + 400] else PEOPLE[i % len(PEOPLE)]
        for variant in {n, _html.escape(n)}:
            html = html.replace(variant, new)
        parts = n.split()
        if len(parts) == 2:
            html = html.replace(parts[0], new.split()[0]).replace(parts[1], new.split()[-1])
            initials = parts[0][0] + parts[1][0]
            html = re.sub(r'(userinitials[^>]*>)' + re.escape(initials) + '<', r'\g<1>' + new[0] + '<', html)
    return html


def build_files(folder):
    """Write each lecture's text as a PDF, once (LibreOffice turns the text files into PDFs)."""
    os.makedirs(folder, exist_ok=True)
    todo = []
    for cmid, (name, text) in FILES.items():
        stem = str(cmid)
        if not os.path.exists(os.path.join(folder, stem + '.pdf')):
            with open(os.path.join(folder, stem + '.txt'), 'w', encoding='utf8') as f:
                f.write(text + '\n')
            todo.append(stem + '.txt')
    for i in range(0, len(todo), 40):
        subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', *todo[i:i + 40]], cwd=folder,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    for t in todo:
        try:
            os.remove(os.path.join(folder, t))
        except OSError:
            pass
