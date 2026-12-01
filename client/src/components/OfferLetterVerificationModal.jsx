import React, { useState, useEffect } from 'react';
import Swal from 'sweetalert2';
import { offerLetterAPI } from '../services/api';

export default function OfferLetterVerificationModal({ onClose, onStudentStatusUpdated }) {
  const [activeTab, setActiveTab] = useState('submissions'); // 'submissions' | 'settings'
  const [loading, setLoading] = useState(false);
  const [formConfig, setFormConfig] = useState(null);
  const [submissions, setSubmissions] = useState([]);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [offerTypeFilter, setOfferTypeFilter] = useState('all');

  // Form edit state
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [sampleDocumentUrl, setSampleDocumentUrl] = useState('');
  const [deadline, setDeadline] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // Load Form Config & Submissions
  const loadData = async () => {
    setLoading(true);
    try {
      const [formRes, subsRes] = await Promise.all([
        offerLetterAPI.getForm(),
        offerLetterAPI.getSubmissions({
          department: deptFilter,
          status: statusFilter,
          offerType: offerTypeFilter,
          search: searchTerm,
        }),
      ]);

      if (formRes.data.success && formRes.data.form) {
        setFormConfig(formRes.data.form);
        setTitle(formRes.data.form.title || '');
        setInstructions(formRes.data.form.instructions || '');
        setSampleDocumentUrl(formRes.data.form.sampleDocumentUrl || '');
        if (formRes.data.form.deadline) {
          const d = new Date(formRes.data.form.deadline);
          setDeadline(d.toISOString().slice(0, 16));
        }
        setIsActive(formRes.data.form.isActive ?? true);
      }

      if (subsRes.data.success) {
        setSubmissions(subsRes.data.submissions || []);
      }
    } catch (err) {
      console.error('Error loading offer letters:', err);
      Swal.fire('Error', err.response?.data?.message || 'Failed to load offer letter submissions.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [deptFilter, statusFilter, offerTypeFilter]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadData();
  };

  // Verify and Mark Placed
  const handleVerifySubmission = async (sub) => {
    const defaultRole = sub.jobRole || '';
    const defaultCTC = sub.packageCTC || sub.stipend || '';

    const { value: formValues } = await Swal.fire({
      title: `Verify Offer: ${sub.studentName}`,
      html: `
        <div class="text-start">
          <div class="alert alert-info py-2 small mb-3">
            <i class="bi bi-info-circle-fill me-1"></i>
            Verifying this submission will officially mark <strong>${sub.studentName} (${sub.rollNumber})</strong> as <strong>Placed</strong> in the institutional portal and update their profile across all registries.
          </div>
          <p class="small text-muted mb-1">Company: <strong class="text-dark">${sub.companyName}</strong></p>
          <p class="small text-muted mb-2">Offer Type: <span class="badge bg-primary-subtle text-primary border">${sub.offerType}</span></p>
          
          <label class="form-label small fw-semibold text-dark mb-1">Confirmed Designation / Role:</label>
          <input id="swal-role" class="form-control form-control-sm mb-2" value="${defaultRole}" placeholder="e.g. Associate Software Engineer" />
          
          <label class="form-label small fw-semibold text-dark mb-1">Confirmed Package CTC / Stipend:</label>
          <input id="swal-ctc" class="form-control form-control-sm mb-2" value="${defaultCTC}" placeholder="e.g. 8.5 LPA or 25000/mo" />
          
          <label class="form-label small fw-semibold text-dark mb-1">Verification Remarks / Notes (Optional):</label>
          <textarea id="swal-remarks" class="form-control form-control-sm" rows="2" placeholder="e.g. Verified against official offer letter PDF."></textarea>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: '<i class="bi bi-check2-circle me-1"></i> Verify & Mark Placed',
      confirmButtonColor: '#16a34a',
      cancelButtonText: 'Cancel',
      focusConfirm: false,
      preConfirm: () => {
        const role = document.getElementById('swal-role').value;
        const ctc = document.getElementById('swal-ctc').value;
        const remarks = document.getElementById('swal-remarks').value;
        if (!role || !role.trim()) {
          Swal.showValidationMessage('Role / Designation is required');
          return false;
        }
        return { role: role.trim(), ctc: ctc.trim(), remarks: remarks.trim() };
      },
    });

    if (formValues) {
      try {
        const res = await offerLetterAPI.verifySubmission(sub.id || sub.submissionId || sub._id, {
          status: 'Verified & Placed',
          verifiedRole: formValues.role,
          verifiedCTC: formValues.ctc,
          remarks: formValues.remarks,
        });

        if (res.data.success) {
          Swal.fire({
            icon: 'success',
            title: 'Verified & Placed!',
            text: `${sub.studentName} has been verified and marked as Placed in ${sub.companyName}.`,
            timer: 2500,
            showConfirmButton: false,
          });
          loadData();
          if (onStudentStatusUpdated) onStudentStatusUpdated();
        }
      } catch (err) {
        Swal.fire('Error', err.response?.data?.message || 'Failed to verify offer letter.', 'error');
      }
    }
  };

  // Reject / Request Correction
  const handleRejectSubmission = async (sub) => {
    const { value: remarks } = await Swal.fire({
      title: 'Reject / Request Resubmission',
      text: `Provide the reason why ${sub.studentName}'s offer letter is rejected:`,
      input: 'textarea',
      inputPlaceholder: 'e.g. Illegible offer letter document; Please re-upload official appointment letter with company seal.',
      inputValidator: (value) => {
        if (!value || !value.trim()) {
          return 'Reason for rejection is required';
        }
      },
      showCancelButton: true,
      confirmButtonText: 'Reject Submission',
      confirmButtonColor: '#dc2626',
    });

    if (remarks) {
      try {
        const res = await offerLetterAPI.verifySubmission(sub.id || sub.submissionId || sub._id, {
          status: 'Rejected',
          remarks: remarks.trim(),
        });
        if (res.data.success) {
          Swal.fire('Status Updated', 'The offer letter has been marked as Rejected and the student was notified.', 'info');
          loadData();
        }
      } catch (err) {
        Swal.fire('Error', err.response?.data?.message || 'Failed to reject offer letter.', 'error');
      }
    }
  };

  // Save Form Settings
  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await offerLetterAPI.updateForm({
        title,
        instructions,
        sampleDocumentUrl,
        deadline: deadline || null,
        isActive,
      });
      if (res.data.success) {
        Swal.fire('Success', 'Offer Letter Form settings updated successfully.', 'success');
        setFormConfig(res.data.form);
        setActiveTab('submissions');
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to update form settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const verifiedCount = submissions.filter((s) => s.status === 'Verified & Placed').length;
  const pendingCount = submissions.filter((s) => s.status === 'Pending Verification').length;
  const rejectedCount = submissions.filter((s) => s.status === 'Rejected').length;

  return (
    <div
      className="modal fade show d-block"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.7)', zIndex: 1055 }}
      tabIndex="-1"
    >
      <div className="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
        <div className="modal-content shadow-2xl border-0 rounded-4 overflow-hidden">
          {/* Header */}
          <div className="modal-header bg-slate-900 text-white border-0 py-3 px-4 d-flex justify-content-between align-items-center">
            <div className="d-flex align-items-center gap-3">
              <div className="bg-emerald-500/20 p-2.5 rounded-xl border border-emerald-500/30 text-emerald-400">
                <i className="bi bi-file-earmark-check-fill fs-4"></i>
              </div>
              <div>
                <h5 className="modal-title fw-bold mb-0 text-white">
                  Placement & Internship Offer Letter Center
                </h5>
                <span className="small text-slate-400">
                  Collect, verify, and register official student offer letters for campus placement records.
                </span>
              </div>
            </div>
            <button
              type="button"
              className="btn-close btn-close-white"
              onClick={onClose}
              aria-label="Close"
            ></button>
          </div>

          {/* Subheader & Stats */}
          <div className="bg-slate-800 text-white px-4 py-2.5 border-top border-slate-700/60 d-flex flex-wrap justify-content-between align-items-center gap-3">
            <div className="d-flex gap-2">
              <button
                className={`btn btn-sm ${activeTab === 'submissions' ? 'btn-emerald-600 text-white bg-emerald-600' : 'btn-outline-light text-slate-300'}`}
                onClick={() => setActiveTab('submissions')}
              >
                <i className="bi bi-inbox-fill me-1"></i> Submissions ({submissions.length})
              </button>
              <button
                className={`btn btn-sm ${activeTab === 'settings' ? 'btn-emerald-600 text-white bg-emerald-600' : 'btn-outline-light text-slate-300'}`}
                onClick={() => setActiveTab('settings')}
              >
                <i className="bi bi-gear-fill me-1"></i> Form Settings & Instructions
              </button>
            </div>

            <div className="d-flex align-items-center gap-2 small">
              <span className="badge bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2 py-1">
                <i className="bi bi-check-circle-fill me-1"></i> {verifiedCount} Verified & Placed
              </span>
              <span className="badge bg-amber-500/20 text-amber-400 border border-amber-500/30 px-2 py-1">
                <i className="bi bi-clock-fill me-1"></i> {pendingCount} Pending Verification
              </span>
              {rejectedCount > 0 && (
                <span className="badge bg-rose-500/20 text-rose-400 border border-rose-500/30 px-2 py-1">
                  <i className="bi bi-x-circle-fill me-1"></i> {rejectedCount} Rejected
                </span>
              )}
            </div>
          </div>

          {/* Body */}
          <div className="modal-body p-4 bg-slate-50">
            {activeTab === 'submissions' ? (
              <div>
                {/* Filter Bar */}
                <div className="card shadow-sm border-0 rounded-3 mb-3 p-3 bg-white">
                  <form onSubmit={handleSearchSubmit} className="row g-2 align-items-center">
                    <div className="col-12 col-md-4">
                      <div className="input-group input-group-sm">
                        <span className="input-group-text bg-light border-end-0">
                          <i className="bi bi-search text-muted"></i>
                        </span>
                        <input
                          type="text"
                          className="form-control border-start-0"
                          placeholder="Search student, roll #, company..."
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="col-6 col-md-2">
                      <select
                        className="form-select form-select-sm"
                        value={deptFilter}
                        onChange={(e) => setDeptFilter(e.target.value)}
                      >
                        <option value="all">All Departments</option>
                        <option value="CSE">CSE</option>
                        <option value="IT">IT</option>
                        <option value="ECE">ECE</option>
                        <option value="EEE">EEE</option>
                        <option value="MECH">MECH</option>
                        <option value="CIVIL">CIVIL</option>
                        <option value="AIDS">AIDS</option>
                      </select>
                    </div>
                    <div className="col-6 col-md-2">
                      <select
                        className="form-select form-select-sm"
                        value={offerTypeFilter}
                        onChange={(e) => setOfferTypeFilter(e.target.value)}
                      >
                        <option value="all">All Offer Types</option>
                        <option value="Job Offer">Job Offer</option>
                        <option value="Internship">Internship</option>
                        <option value="Internship + Full Time">Internship + Job</option>
                      </select>
                    </div>
                    <div className="col-6 col-md-2">
                      <select
                        className="form-select form-select-sm"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                      >
                        <option value="all">All Statuses</option>
                        <option value="Pending Verification">Pending Verification</option>
                        <option value="Verified & Placed">Verified & Placed</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                    </div>
                    <div className="col-6 col-md-2 d-flex gap-2">
                      <button type="submit" className="btn btn-primary btn-sm w-100 fw-semibold">
                        Filter
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        onClick={() => {
                          setSearchTerm('');
                          setDeptFilter('all');
                          setStatusFilter('all');
                          setOfferTypeFilter('all');
                        }}
                        title="Reset Filters"
                      >
                        <i className="bi bi-arrow-counterclockwise"></i>
                      </button>
                    </div>
                  </form>
                </div>

                {/* Submissions Table */}
                <div className="card shadow-sm border-0 rounded-3 overflow-hidden bg-white">
                  <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0 small">
                      <thead className="table-light text-slate-700 text-uppercase" style={{ fontSize: '0.75rem' }}>
                        <tr>
                          <th>Student Details</th>
                          <th>Company & Role</th>
                          <th>Offer Type</th>
                          <th>Package / Stipend</th>
                          <th>Offer Letter</th>
                          <th>Submitted On</th>
                          <th>Status</th>
                          <th className="text-end">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loading ? (
                          <tr>
                            <td colSpan="8" className="text-center py-5 text-muted">
                              <div className="spinner-border spinner-border-sm text-primary me-2"></div>
                              Loading offer letter submissions...
                            </td>
                          </tr>
                        ) : submissions.length === 0 ? (
                          <tr>
                            <td colSpan="8" className="text-center py-5 text-muted">
                              <i className="bi bi-inbox fs-2 text-slate-300 d-block mb-2"></i>
                              No offer letter submissions found matching criteria.
                            </td>
                          </tr>
                        ) : (
                          submissions.map((sub, idx) => {
                            const isVerified = sub.status === 'Verified & Placed';
                            const isRejected = sub.status === 'Rejected';
                            const isPending = !isVerified && !isRejected;

                            return (
                              <tr key={sub.id || sub.submissionId || idx} className={isVerified ? 'table-success-subtle' : ''}>
                                <td>
                                  <div className="fw-bold text-slate-900">{sub.studentName}</div>
                                  <div className="text-muted font-monospace" style={{ fontSize: '0.75rem' }}>
                                    {sub.rollNumber} • {sub.department} ({sub.section || 'A'})
                                  </div>
                                </td>
                                <td>
                                  <div className="fw-bold text-slate-800">{sub.companyName}</div>
                                  <div className="text-muted small">{sub.jobRole}</div>
                                </td>
                                <td>
                                  <span
                                    className={`badge ${
                                      sub.offerType?.includes('Intern')
                                        ? 'bg-purple-100 text-purple-700 border border-purple-200'
                                        : 'bg-blue-100 text-blue-700 border border-blue-200'
                                    }`}
                                  >
                                    {sub.offerType || 'Full Time'}
                                  </span>
                                  {sub.conversionStatus && (
                                    <div className="mt-1">
                                      <span
                                        className={`badge ${
                                          sub.conversionStatus === 'Converted'
                                            ? 'bg-success text-white'
                                            : 'bg-info-subtle text-info border border-info-subtle'
                                        }`}
                                        style={{ fontSize: '0.65rem' }}
                                      >
                                        {sub.conversionStatus}
                                        {sub.postInternshipOutcome?.currentActivity
                                          ? ` • ${sub.postInternshipOutcome.currentActivity}`
                                          : ''}
                                      </span>
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <div className="fw-bold text-emerald-700">
                                    {sub.packageCTC ? `${sub.packageCTC}` : sub.stipend ? `${sub.stipend}` : sub.ctcOrStipend || 'As Offered'}
                                  </div>
                                  {(sub.internshipDuration || sub.durationMonths) && (
                                    <div className="text-muted" style={{ fontSize: '0.7rem' }}>
                                      Duration: {sub.internshipDuration || `${sub.durationMonths} mo`}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  {sub.offerLetterUrl ? (
                                    <a
                                      href={sub.offerLetterUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="btn btn-xs btn-outline-primary fw-semibold d-inline-flex align-items-center gap-1"
                                      style={{ fontSize: '0.72rem', padding: '2px 8px' }}
                                    >
                                      <i className="bi bi-file-earmark-pdf-fill text-danger"></i> View Letter
                                    </a>
                                  ) : (
                                    <span className="text-muted small">No Doc Attached</span>
                                  )}
                                </td>
                                <td className="text-muted" style={{ fontSize: '0.75rem' }}>
                                  {sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : 'Recent'}
                                </td>
                                <td>
                                  {isVerified ? (
                                    <span className="badge bg-success-subtle text-success border border-success">
                                      <i className="bi bi-check2-circle me-1"></i> Verified & Placed
                                    </span>
                                  ) : isRejected ? (
                                    <span className="badge bg-danger-subtle text-danger border border-danger">
                                      <i className="bi bi-x-circle me-1"></i> Rejected
                                    </span>
                                  ) : (
                                    <span className="badge bg-warning-subtle text-warning-emphasis border border-warning">
                                      <i className="bi bi-hourglass-split me-1"></i> Pending Verification
                                    </span>
                                  )}
                                  {sub.verificationRemarks && (
                                    <div className="small text-muted mt-1" style={{ fontSize: '0.7rem', maxWidth: '160px' }}>
                                      <em>{sub.verificationRemarks}</em>
                                    </div>
                                  )}
                                </td>
                                <td className="text-end">
                                  <div className="btn-group btn-group-sm">
                                    <button
                                      className="btn btn-success btn-sm fw-semibold"
                                      onClick={() => handleVerifySubmission(sub)}
                                      title="Verify Offer Letter & Mark Placed"
                                    >
                                      <i className="bi bi-check-lg me-1"></i> {isVerified ? 'Re-Verify' : 'Verify'}
                                    </button>
                                    {!isRejected && (
                                      <button
                                        className="btn btn-outline-danger btn-sm"
                                        onClick={() => handleRejectSubmission(sub)}
                                        title="Reject / Request Correction"
                                      >
                                        <i className="bi bi-x-lg"></i>
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              /* Settings Tab */
              <div className="card shadow-sm border-0 rounded-3 p-4 bg-white">
                <form onSubmit={handleSaveSettings}>
                  <h6 className="fw-bold text-slate-800 mb-3 border-bottom pb-2">
                    <i className="bi bi-sliders me-2 text-primary"></i> Offer Letter Collection Form Settings
                  </h6>

                  <div className="row g-3">
                    <div className="col-12 col-md-8">
                      <label className="form-label small fw-semibold">Form Title</label>
                      <input
                        type="text"
                        className="form-control"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        required
                      />
                    </div>
                    <div className="col-12 col-md-4">
                      <label className="form-label small fw-semibold">Submission Deadline</label>
                      <input
                        type="datetime-local"
                        className="form-control"
                        value={deadline}
                        onChange={(e) => setDeadline(e.target.value)}
                      />
                    </div>

                    <div className="col-12">
                      <label className="form-label small fw-semibold">Instructions & Guidelines</label>
                      <textarea
                        className="form-control"
                        rows="4"
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                        required
                      ></textarea>
                      <small className="text-muted">
                        Explain required document formats (PDF only, company seal/letterhead, joining dates, etc.).
                      </small>
                    </div>

                    <div className="col-12 col-md-8">
                      <label className="form-label small fw-semibold">Sample Template / Verification Guidelines Link (Optional)</label>
                      <input
                        type="url"
                        className="form-control"
                        placeholder="https://drive.google.com/... or institutional guideline link"
                        value={sampleDocumentUrl}
                        onChange={(e) => setSampleDocumentUrl(e.target.value)}
                      />
                    </div>

                    <div className="col-12 col-md-4 d-flex align-items-center">
                      <div className="form-check form-switch mt-4">
                        <input
                          className="form-check-input"
                          type="checkbox"
                          id="activeSwitch"
                          checked={isActive}
                          onChange={(e) => setIsActive(e.target.checked)}
                        />
                        <label className="form-check-label fw-semibold small" htmlFor="activeSwitch">
                          Form Active & Open for Submissions
                        </label>
                      </div>
                    </div>

                    <div className="col-12 text-end pt-3 border-top">
                      <button
                        type="submit"
                        className="btn btn-primary fw-semibold px-4"
                        disabled={savingSettings}
                      >
                        {savingSettings ? (
                          <span>
                            <span className="spinner-border spinner-border-sm me-2"></span>Saving...
                          </span>
                        ) : (
                          <span>
                            <i className="bi bi-save me-1"></i> Save Form Settings
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="modal-footer bg-slate-100 border-top py-2 px-4 d-flex justify-content-between">
            <span className="text-muted small">
              Placement Cell Accreditation Module • Verification auto-updates Student Profiles & Excels
            </span>
            <button type="button" className="btn btn-secondary btn-sm px-4 fw-semibold" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
