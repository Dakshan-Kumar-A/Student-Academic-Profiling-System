import React, { useState, useRef, useEffect } from 'react';

export const INSTITUTIONAL_DEPARTMENTS = [
  { code: 'CSE', name: 'Computer Science and Engineering', label: 'Computer Science and Engineering (CSE)' },
  { code: 'IT', name: 'Information Technology', label: 'Information Technology (IT)' },
  { code: 'ECE', name: 'Electronics and Communication Engineering', label: 'Electronics and Communication Engineering (ECE)' },
  { code: 'EEE', name: 'Electrical and Electronics Engineering', label: 'Electrical and Electronics Engineering (EEE)' },
  { code: 'MECH', name: 'Mechanical Engineering', label: 'Mechanical Engineering (MECH)' },
  { code: 'CIVIL', name: 'Civil Engineering', label: 'Civil Engineering (CIVIL)' },
  { code: 'AI & DS', name: 'Artificial Intelligence and Data Science', label: 'Artificial Intelligence & Data Science (AI & DS)' },
  { code: 'Placement Cell', name: 'Placement Cell', label: 'Placement Cell' },
];

/**
 * DepartmentDropdown
 * Reusable dropdown component with checkboxes for institutional departments.
 *
 * Props:
 * - selected: Array of strings (for multi) or single string (for single)
 * - onChange: (newVal) => void
 * - mode: 'multi' (default) | 'single'
 * - placeholder: string (default: 'All Departments')
 * - size: 'sm' | 'md'
 * - className: string
 */
export default function DepartmentDropdown({
  selected = [],
  onChange,
  mode = 'multi',
  placeholder = 'All Departments',
  size = 'sm',
  className = '',
  includeAllOption = true,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const dropdownRef = useRef(null);

  // Close when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Normalize selected array
  const selectedList = Array.isArray(selected)
    ? selected
    : selected && selected !== 'all'
    ? [selected]
    : [];

  const filteredDepts = INSTITUTIONAL_DEPARTMENTS.filter(
    (d) =>
      d.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      d.code.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const isAllSelected =
    selectedList.length === 0 || selectedList.length === INSTITUTIONAL_DEPARTMENTS.length;

  const handleToggle = (dept) => {
    if (mode === 'single') {
      onChange(dept.name);
      setIsOpen(false);
      return;
    }

    // Check by name or code
    const isSelected = selectedList.some(
      (s) => s.toLowerCase() === dept.name.toLowerCase() || s.toLowerCase() === dept.code.toLowerCase()
    );

    let updated;
    if (isSelected) {
      updated = selectedList.filter(
        (s) => s.toLowerCase() !== dept.name.toLowerCase() && s.toLowerCase() !== dept.code.toLowerCase()
      );
    } else {
      updated = [...selectedList, dept.name];
    }
    onChange(updated);
  };

  const handleSelectAll = () => {
    if (selectedList.length === INSTITUTIONAL_DEPARTMENTS.length) {
      onChange([]);
    } else {
      onChange(INSTITUTIONAL_DEPARTMENTS.map((d) => d.name));
    }
  };

  const handleClear = (e) => {
    e.stopPropagation();
    onChange(mode === 'single' ? '' : []);
  };

  // Label to show on button
  const getButtonLabel = () => {
    if (mode === 'single') {
      if (!selected || selected === 'all') return placeholder;
      const found = INSTITUTIONAL_DEPARTMENTS.find(
        (d) => d.name.toLowerCase() === selected.toLowerCase() || d.code.toLowerCase() === selected.toLowerCase()
      );
      return found ? found.label : selected;
    }

    if (selectedList.length === 0 || selectedList.length === INSTITUTIONAL_DEPARTMENTS.length) {
      return placeholder;
    }
    if (selectedList.length === 1) {
      const found = INSTITUTIONAL_DEPARTMENTS.find(
        (d) =>
          d.name.toLowerCase() === selectedList[0].toLowerCase() ||
          d.code.toLowerCase() === selectedList[0].toLowerCase()
      );
      return found ? found.code : selectedList[0];
    }
    return `${selectedList.length} Depts Selected`;
  };

  return (
    <div className={`position-relative d-inline-block w-100 ${className}`} ref={dropdownRef}>
      <button
        type="button"
        className={`btn btn-${size === 'sm' ? 'sm' : ''} btn-outline-secondary w-100 d-flex justify-content-between align-items-center text-start bg-white shadow-sm`}
        style={{
          borderColor: isOpen ? '#0d6efd' : '#ced4da',
          minHeight: size === 'sm' ? '31px' : '38px',
        }}
        onClick={() => setIsOpen(!isOpen)}
      >
        <span className="text-truncate me-2 small fw-medium text-dark">
          <i className="bi bi-building me-1 text-primary"></i>
          {getButtonLabel()}
        </span>
        <div className="d-flex align-items-center gap-1">
          {selectedList.length > 0 && selectedList.length < INSTITUTIONAL_DEPARTMENTS.length && (
            <span
              className="badge bg-primary rounded-pill px-1"
              style={{ fontSize: '0.65rem' }}
              onClick={handleClear}
              title="Clear Selection"
            >
              {selectedList.length} &times;
            </span>
          )}
          <i className={`bi bi-chevron-${isOpen ? 'up' : 'down'} small text-muted`}></i>
        </div>
      </button>

      {isOpen && (
        <div
          className="dropdown-menu show p-2 shadow border-0 rounded-3 mt-1"
          style={{
            minWidth: '280px',
            maxWidth: '340px',
            zIndex: 1060,
            fontSize: '0.85rem',
            left: 0,
            right: 'auto',
          }}
        >
          {/* Search Box */}
          <div className="mb-2 position-relative">
            <input
              type="text"
              className="form-control form-control-sm ps-4"
              placeholder="Filter departments..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              autoFocus
            />
            <i
              className="bi bi-search position-absolute text-muted"
              style={{ left: '10px', top: '7px', fontSize: '0.75rem' }}
            ></i>
          </div>

          {/* Quick Select Buttons (for multi-select) */}
          {mode === 'multi' && includeAllOption && (
            <div className="d-flex justify-content-between align-items-center pb-2 mb-2 border-bottom">
              <button
                type="button"
                className="btn btn-link btn-sm p-0 text-decoration-none small fw-semibold"
                onClick={handleSelectAll}
              >
                {selectedList.length === INSTITUTIONAL_DEPARTMENTS.length ? 'Deselect All' : 'Select All'}
              </button>
              {selectedList.length > 0 && (
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0 text-decoration-none small text-danger"
                  onClick={() => onChange([])}
                >
                  Reset (All)
                </button>
              )}
            </div>
          )}

          {/* Department List with Checkboxes */}
          <div style={{ maxHeight: '220px', overflowY: 'auto' }} className="pe-1">
            {filteredDepts.length === 0 ? (
              <div className="text-muted small text-center py-2">No departments matched.</div>
            ) : (
              filteredDepts.map((dept) => {
                const isChecked = selectedList.some(
                  (s) =>
                    s.toLowerCase() === dept.name.toLowerCase() ||
                    s.toLowerCase() === dept.code.toLowerCase()
                );
                return (
                  <div
                    key={dept.code}
                    className={`form-check px-2 py-1 rounded cursor-pointer d-flex align-items-center ${
                      isChecked ? 'bg-primary-subtle text-primary fw-medium' : 'hover-bg-light'
                    }`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => handleToggle(dept)}
                  >
                    <input
                      className="form-check-input me-2 mt-0 cursor-pointer"
                      type={mode === 'single' ? 'radio' : 'checkbox'}
                      name={mode === 'single' ? 'deptRadio' : undefined}
                      checked={isChecked}
                      onChange={() => {}} // handled by parent div onClick
                    />
                    <label
                      className="form-check-label w-100 cursor-pointer small mb-0 d-flex justify-content-between align-items-center"
                      style={{ cursor: 'pointer' }}
                    >
                      <span className="text-truncate" title={dept.name}>
                        {dept.name}
                      </span>
                      <span className="badge bg-light text-secondary border ms-1">{dept.code}</span>
                    </label>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
