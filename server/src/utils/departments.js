const DEPARTMENT_ALIASES = {
  CSE: ['CSE', 'Computer Science and Engineering', 'Computer Science & Engineering'],
  IT: ['IT', 'Information Technology'],
  ECE: ['ECE', 'Electronics and Communication Engineering', 'Electronics & Communication Engineering'],
  EEE: ['EEE', 'Electrical and Electronics Engineering', 'Electrical & Electronics Engineering'],
  MECH: ['MECH', 'Mechanical Engineering'],
  CIVIL: ['CIVIL', 'Civil Engineering'],
  'AI & DS': ['AI & DS', 'AIDS', 'AI-DS', 'Artificial Intelligence and Data Science', 'Artificial Intelligence & Data Science'],
  'Placement Cell': ['Placement Cell', 'Placement'],
};

function getCanonicalDepartment(d) {
  if (!d) return '';
  const trimmed = String(d).trim();
  for (const [code, aliases] of Object.entries(DEPARTMENT_ALIASES)) {
    if (code.toLowerCase() === trimmed.toLowerCase() || aliases.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
      return aliases[1] || code;
    }
  }
  return trimmed;
}

function getDepartmentAliases(d) {
  if (!d) return [];
  const trimmed = String(d).trim();
  for (const [code, aliases] of Object.entries(DEPARTMENT_ALIASES)) {
    if (code.toLowerCase() === trimmed.toLowerCase() || aliases.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
      return Array.from(new Set([code, ...aliases]));
    }
  }
  return [trimmed];
}

function buildDepartmentFilter(d) {
  if (!d || d === 'all') return null;
  const rawList = (Array.isArray(d) ? d : String(d).split(',')).map((x) => String(x).trim()).filter(Boolean);
  if (rawList.length === 0 || rawList.includes('all')) return null;

  const expanded = new Set();
  rawList.forEach((item) => {
    expanded.add(item);
    for (const [code, aliases] of Object.entries(DEPARTMENT_ALIASES)) {
      if (code.toLowerCase() === item.toLowerCase() || aliases.some((a) => a.toLowerCase() === item.toLowerCase())) {
        aliases.forEach((a) => expanded.add(a));
        expanded.add(code);
      }
    }
  });
  const list = Array.from(expanded);
  return { department: { $in: list } };
}

module.exports = {
  DEPARTMENT_ALIASES,
  getCanonicalDepartment,
  getDepartmentAliases,
  buildDepartmentFilter,
};
