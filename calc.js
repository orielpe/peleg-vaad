// Pure calculations. No DOM here, so it can be tested in Node.
(function (root) {
  const LEAD = 'הנהגה';
  const OTHER_LABEL = 'אחר (לא משויך לסעיף)';

  function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return v;
    const n = parseFloat(String(v).replace(/[^\d.\-]/g, ''));
    return isNaN(n) ? 0 : n;
  }
  // Rows added on the page but not yet saved carry a temporary id; they cannot be edited yet.
  const realId = (v) => (v && !String(v).startsWith('tmp') ? String(v) : '');
  const round2 = (n) => Math.round(n * 100) / 100;
  // Leadership share is rounded to the nearest whole shekel (what classes actually transfer);
  // the class keeps the rest, so the two parts always add up to what was collected.
  const leadPart = (amount, leadPct) => Math.round(round2(amount * leadPct));

  // settings: rows [{הגדרה, ערך}] -> object
  function readSettings(rows) {
    const s = {};
    rows.forEach((r) => { if (r['הגדרה']) s[String(r['הגדרה']).trim()] = r['ערך']; });
    const classPct = num(s['אחוז לכיתה']) || 0.55;
    return {
      year: s['שנת לימודים'] || '',
      classPct: classPct > 1 ? classPct / 100 : classPct,
      leadPct: 1 - (classPct > 1 ? classPct / 100 : classPct),
      leadOriginal: num(s['תקציב הנהגה מקורי']),
    };
  }

  function readClasses(rows, settings) {
    return rows
      .filter((r) => r['כיתה'] && String(r['כיתה']).trim())
      .map((r) => {
        const students = num(r['תלמידים']);
        const perStudent = num(r['תשלום לתלמיד']);
        const income = num(r['נגבה בפועל']);
        const expected = students * perStudent;
        return {
          name: String(r['כיתה']).trim(),
          students, perStudent, income, expected,
          classShare: round2(income - leadPart(income, settings.leadPct)),
          leadShare: leadPart(income, settings.leadPct),
          expectedClassShare: round2(expected - leadPart(expected, settings.leadPct)),
          expectedLeadShare: leadPart(expected, settings.leadPct),
        };
      });
  }

  function readCategories(rows) {
    return rows
      .filter((r) => r['תקציב'] && r['סעיף'])
      .map((r) => ({
        budget: String(r['תקציב']).trim(),
        name: String(r['סעיף']).trim(),
        planned: num(r['תקציב מתוכנן']),
        notes: r['הערות'] ? String(r['הערות']) : '',
        id: realId(r['מזהה']),
      }));
  }

  // gviz sort stamp (local midnight ms) -> yyyy-mm-dd for date inputs
  function iso(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function readExpenses(rows) {
    return rows
      .filter((r) => r['תקציב'] && num(r['סכום']) !== 0)
      .map((r) => ({
        date: r['תאריך'] || '',
        dateSort: r._sort_תאריך || 0,
        budget: String(r['תקציב']).trim(),
        category: r['סעיף'] ? String(r['סעיף']).trim() : '',
        description: r['תיאור'] ? String(r['תיאור']) : '',
        amount: num(r['סכום']),
        paidBy: r['מי שילם'] ? String(r['מי שילם']) : '',
        reimbursed: String(r['הוחזר'] || '').trim() === 'כן',
        reimbursedDate: r['תאריך החזר'] || '',
        notes: r['הערות'] ? String(r['הערות']) : '',
        id: realId(r['מזהה']),
        dateIso: iso(r._sort_תאריך),
        reimbursedDateIso: iso(r['_sort_תאריך החזר']),
      }));
  }

  // Change log rows, newest first.
  function readLog(rows) {
    return (rows || [])
      .filter((r) => r['פעולה'])
      .map((r) => ({
        time: r['זמן'] || '',
        sort: r._sort_זמן || 0,
        who: String(r['מי'] || ''),
        budget: String(r['תקציב'] || '').trim(),
        action: String(r['פעולה'] || ''),
        details: String(r['פרטים'] || ''),
      }))
      .sort((a, b) => b.sort - a.sort);
  }

  // One budget (a class or the leadership): totals, planning table, expenses.
  function budgetView(budgetName, collected, categories, expenses) {
    const exp = expenses
      .filter((e) => e.budget === budgetName)
      .sort((a, b) => b.dateSort - a.dateSort);
    const cats = categories.filter((c) => c.budget === budgetName);
    const known = new Set(cats.map((c) => c.name));
    const rows = cats.map((c) => {
      const actual = round2(exp.filter((e) => e.category === c.name).reduce((s, e) => s + e.amount, 0));
      return { id: c.id, name: c.name, notes: c.notes, planned: c.planned, actual, remaining: round2(c.planned - actual) };
    });
    const other = round2(exp.filter((e) => !known.has(e.category)).reduce((s, e) => s + e.amount, 0));
    if (other) rows.push({ id: '', other: true, name: OTHER_LABEL, notes: '', planned: 0, actual: other, remaining: -other });
    const spent = round2(exp.reduce((s, e) => s + e.amount, 0));
    const planned = round2(rows.reduce((s, r) => s + r.planned, 0));
    const pendingReimburse = round2(exp.filter((e) => e.paidBy && !e.reimbursed).reduce((s, e) => s + e.amount, 0));
    return {
      name: budgetName,
      collected: round2(collected),
      spent,
      balance: round2(collected - spent),
      planned,
      unplanned: round2(collected - planned),
      pendingReimburse,
      rows,
      expenses: exp,
    };
  }

  function compute(raw) {
    const settings = readSettings(raw.settings);
    const classes = readClasses(raw.classes, settings);
    const categories = readCategories(raw.categories);
    const expenses = readExpenses(raw.expenses);
    const log = readLog(raw.log);
    const totalIncome = round2(classes.reduce((s, c) => s + c.income, 0));
    const totalExpected = round2(classes.reduce((s, c) => s + c.expected, 0));
    const leadCollected = round2(classes.reduce((s, c) => s + c.leadShare, 0));
    const leadExpected = round2(classes.reduce((s, c) => s + c.expectedLeadShare, 0));

    const classViews = {};
    classes.forEach((c) => {
      const v = budgetView(c.name, c.classShare, categories, expenses);
      v.info = c;
      v.expectedCollected = c.expectedClassShare;
      classViews[c.name] = v;
    });
    const leadership = budgetView(LEAD, leadCollected, categories, expenses);
    leadership.expectedCollected = leadExpected;
    leadership.original = settings.leadOriginal;

    return { settings, classes, classViews, leadership, totalIncome, totalExpected, categories, expenses, log };
  }

  const api = { compute, num, LEAD };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Calc = api;
})(this);
