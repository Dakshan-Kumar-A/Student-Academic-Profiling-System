import React, { useState, useEffect } from 'react';
import Swal from 'sweetalert2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  ArcElement,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import Navbar from '../components/Navbar';
import FloatingCohortWindow from '../components/FloatingCohortWindow';
import StudentProfileModal from '../components/StudentProfileModal';
import CommunicationHub from '../components/CommunicationHub';
import TicketSupportCenter from '../components/TicketSupportCenter';
import CustomExcelExportModal from '../components/CustomExcelExportModal';
import OfferLetterVerificationModal from '../components/OfferLetterVerificationModal';
import { placementAPI, ticketAPI, excelAPI, triggerBlobDownload, offerLetterAPI } from '../services/api';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  ArcElement
);

const DEPARTMENT_OPTIONS = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'];
const BATCH_OPTIONS = ['2023-2027', '2024-2028', '2025-2029'];

export default function PlacementDashboard({ user }) {
  const currentUser = user || JSON.parse(localStorage.getItem('user') || '{}');
  const [activeTab, setActiveTab] = useState('analytics'); // analytics | drives | students | unwillingness | excels | communication | tickets
  const [showCustomExportModal, setShowCustomExportModal] = useState(false);

  // Policy State
  const [policy, setPolicy] = useState(null);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [policyForm, setPolicyForm] = useState({
    batch: '2023-2027',
    ctcMultiplier: 2,
    minCtcIncreaseLpa: 3,
    dreamTierThresholdLpa: 10,
    allowDreamUpgrade: true,
    policyDescription: '',
  });

  // Analytics & Filtering State
  const [analytics, setAnalytics] = useState(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [filterBatch, setFilterBatch] = useState('2023-2027');
  const [filterDept, setFilterDept] = useState('all');
  const [filterCgpa, setFilterCgpa] = useState('all');
  const [filterPlaced, setFilterPlaced] = useState('all');
  const [filterPlacementType, setFilterPlacementType] = useState('all');
  const [filterArrears, setFilterArrears] = useState('all');
  const [filterSearch, setFilterSearch] = useState('');

  // Floating Student Records Window & Profile View
  const [showFloatingWindow, setShowFloatingWindow] = useState(true);
  const [selectedStudentForView, setSelectedStudentForView] = useState(null);

  const defaultDriveForm = {
    companyName: '',
    jobLocation: '',
    companyDescription: '',
    eligibleDepartments: ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'],
    offerType: 'Full Time',
    internshipDurationMonths: 0,
    stipend: '',
    minCGPA: 6.5,
    standingArrearsAllowed: false,
    maxStandingArrears: 0,
    historyArrearsAllowed: false,
    maxHistoryArrears: 0,
    optInDeadline: '',
    driveDate: '',
    maxRoleChoicesAllowed: 1,
    roles: [
      {
        roleName: 'Associate Software Engineer',
        ctc: '7 LPA',
        minCGPA: 6.5,
        roleDescription: '',
        roleDuties: '',
        roleRequirements: '',
      },
    ],
    rounds: [
      { roundNumber: 1, roundName: 'Aptitude Assessment' },
      { roundNumber: 2, roundName: 'Coding Assessment' },
      { roundNumber: 3, roundName: 'Technical Interview' },
      { roundNumber: 4, roundName: 'HR Interview' },
    ],
    customFormFields: [],
    volunteers: [],
  };

  // Drives State
  const [drivesList, setDrivesList] = useState([]);
  const [loadingDrives, setLoadingDrives] = useState(false);
  const [showCreateDriveModal, setShowCreateDriveModal] = useState(false);
  const [editingDrive, setEditingDrive] = useState(null);
  const [driveForm, setDriveForm] = useState(defaultDriveForm);

  // Round Evaluations State
  const [activeDriveForEvaluations, setActiveDriveForEvaluations] = useState(null);
  const [evaluationData, setEvaluationData] = useState(null);
  const [loadingEvaluations, setLoadingEvaluations] = useState(false);
  const [showRoundsEditor, setShowRoundsEditor] = useState(false);
  const [editableRounds, setEditableRounds] = useState([]);
  const [savingRounds, setSavingRounds] = useState(false);
  const [evaluatorRoundTab, setEvaluatorRoundTab] = useState(1); // roundNumber or 'matrix'
  const [selectedEvalStudentIds, setSelectedEvalStudentIds] = useState([]);
  const [bulkEvaluating, setBulkEvaluating] = useState(false);

  // Volunteer Management Modal State
  const [volunteerDrive, setVolunteerDrive] = useState(null);
  const [volunteerSearch, setVolunteerSearch] = useState('');
  const [volunteerCandidates, setVolunteerCandidates] = useState([]);
  const [loadingVolunteers, setLoadingVolunteers] = useState(false);
  const [savingVolunteers, setSavingVolunteers] = useState(false);

  // Aspirants Filter State
  const [aspirantDeptFilter, setAspirantDeptFilter] = useState('all');
  const [aspirantCgpaFilter, setAspirantCgpaFilter] = useState('all');
  const [aspirantPlacedFilter, setAspirantPlacedFilter] = useState('all');
  const [aspirantSearch, setAspirantSearch] = useState('');

  // Bulk Placement Excel Upload State
  const [showBulkPlacementModal, setShowBulkPlacementModal] = useState(false);
  const [placementExcelFile, setPlacementExcelFile] = useState(null);
  const [bulkPlacementUploading, setBulkPlacementUploading] = useState(false);
  const [bulkPlacementResults, setBulkPlacementResults] = useState(null);

  // Unwillingness Form Builder State
  const [unwillingnessForm, setUnwillingnessForm] = useState(null);
  const [unwillingnessSubmissions, setUnwillingnessSubmissions] = useState([]);
  const [loadingUnwillingness, setLoadingUnwillingness] = useState(false);
  const [unwillingnessDeptFilter, setUnwillingnessDeptFilter] = useState('all');
  const [unwillingnessTypeFilter, setUnwillingnessTypeFilter] = useState('all');
  const [showUnwillingnessBuilder, setShowUnwillingnessBuilder] = useState(false);
  const [unwillingnessBuilderForm, setUnwillingnessBuilderForm] = useState({
    title: 'Placement Unwillingness Undertaking & Documentation Form',
    instructions: 'Mandatory undertaking for students opting for Higher Studies or Entrepreneurship instead of campus placement.',
    deadline: '',
    customFields: [
      {
        fieldLabel: 'Primary Career Track Choice',
        fieldType: 'multiple_choice',
        isRequired: true,
        options: ['Higher Studies', 'Entrepreneurship'],
      },
      {
        fieldLabel: 'Detailed Reason for Opting Out of Campus Placements',
        fieldType: 'paragraph',
        isRequired: true,
        options: [],
      },
      {
        fieldLabel: 'Target University / Institution or Startup Venture Name',
        fieldType: 'text',
        isRequired: true,
        options: [],
      },
      {
        fieldLabel: 'Parent / Guardian Consent Status',
        fieldType: 'multiple_choice',
        isRequired: true,
        options: ['Formal parental consent obtained', 'Consent in progress'],
      },
    ],
  });

  const handleAddBuilderQuestion = () => {
    setUnwillingnessBuilderForm((prev) => ({
      ...prev,
      customFields: [
        ...(prev.customFields || []),
        { fieldLabel: 'New Question', fieldType: 'text', isRequired: false, options: ['Option 1'] },
      ],
    }));
  };

  const handleRemoveBuilderQuestion = (idx) => {
    setUnwillingnessBuilderForm((prev) => ({
      ...prev,
      customFields: (prev.customFields || []).filter((_, i) => i !== idx),
    }));
  };

  const handleUpdateBuilderQuestion = (idx, key, val) => {
    setUnwillingnessBuilderForm((prev) => {
      const fields = [...(prev.customFields || [])];
      fields[idx] = { ...fields[idx], [key]: val };
      return { ...prev, customFields: fields };
    });
  };

  const handleAddBuilderOption = (qIdx) => {
    setUnwillingnessBuilderForm((prev) => {
      const fields = [...(prev.customFields || [])];
      const opts = [...(fields[qIdx].options || []), `Option ${(fields[qIdx].options || []).length + 1}`];
      fields[qIdx] = { ...fields[qIdx], options: opts };
      return { ...prev, customFields: fields };
    });
  };

  const handleRemoveBuilderOption = (qIdx, optIdx) => {
    setUnwillingnessBuilderForm((prev) => {
      const fields = [...(prev.customFields || [])];
      const opts = (fields[qIdx].options || []).filter((_, i) => i !== optIdx);
      fields[qIdx] = { ...fields[qIdx], options: opts };
      return { ...prev, customFields: fields };
    });
  };

  const handleUpdateBuilderOption = (qIdx, optIdx, val) => {
    setUnwillingnessBuilderForm((prev) => {
      const fields = [...(prev.customFields || [])];
      const opts = [...(fields[qIdx].options || [])];
      opts[optIdx] = val;
      fields[qIdx] = { ...fields[qIdx], options: opts };
      return { ...prev, customFields: fields };
    });
  };
  const [savingUnwillingnessForm, setSavingUnwillingnessForm] = useState(false);

  // QS I-Gauge Dept Filter & Drive Tracker State
  const [excel1Dept, setExcel1Dept] = useState('all');
  const [selectedTrackerDriveId, setSelectedTrackerDriveId] = useState('');
  const [showOfferLettersModal, setShowOfferLettersModal] = useState(false);
  const [offerLetterCount, setOfferLetterCount] = useState(0);

  const loadOfferLetterCount = async () => {
    try {
      const res = await offerLetterAPI.getSubmissions();
      if (res.data.success) {
        setOfferLetterCount(res.data.submissions?.length || 0);
      }
    } catch (e) {}
  };

  const handleDownloadExcelLive = async (num, params = {}) => {
    try {
      let res;
      let filename = `Excel_${num}_Report_${Date.now()}.xlsx`;
      if (num === 1) {
        res = await excelAPI.downloadExcel1_QSGauge(params);
        filename = `QS_I-Gauge_Data_${params.department || 'All'}_2025-26.xlsx`;
      } else if (num === 3) {
        res = await excelAPI.downloadExcel3_Drives(params);
        filename = `Drives_Detail_Workbook_${Date.now()}.xlsx`;
      } else if (num === 4) {
        res = await excelAPI.downloadExcel4_Master(params);
        filename = `Master_Placement_Matrix_${Date.now()}.xlsx`;
      } else if (num === 5) {
        res = await excelAPI.downloadExcel5_UnwillingnessPlaced(params);
        filename = `Unwillingness_and_Placed_Register_${Date.now()}.xlsx`;
      }
      triggerBlobDownload(res.data, filename);
      Swal.fire({
        icon: 'success',
        title: 'Download Complete',
        text: `Institutional Excel file "${filename}" downloaded successfully.`,
        timer: 2000,
        showConfirmButton: false,
      });
    } catch (err) {
      Swal.fire('Download Failed', err.response?.data?.message || 'Failed to download Excel report.', 'error');
    }
  };

  const handleDownloadSampleTemplate = async (type) => {
    try {
      const res = await excelAPI.downloadSampleTemplate(type);
      const filename = `Sample_Template_${type}.xlsx`;
      triggerBlobDownload(res.data, filename);
      Swal.fire({
        icon: 'success',
        title: 'Template Downloaded',
        text: `Blank sample template "${filename}" downloaded.`,
        timer: 2000,
        showConfirmButton: false,
      });
    } catch (err) {
      Swal.fire('Download Failed', err.response?.data?.message || 'Failed to download sample template.', 'error');
    }
  };

  const handleDownloadDriveTracker = async (driveId, companyName) => {
    try {
      const res = await excelAPI.downloadDriveTracker(driveId);
      const safeName = (companyName || 'Drive').replace(/[^a-zA-Z0-9_-]/g, '_');
      triggerBlobDownload(res.data, `${safeName}_Drive_Tracker_${Date.now()}.xlsx`);
      Swal.fire({
        icon: 'success',
        title: 'Drive Tracker Downloaded',
        text: `Comprehensive 5-sheet tracker for ${companyName} downloaded successfully.`,
        timer: 2000,
        showConfirmButton: false,
      });
    } catch (err) {
      Swal.fire('Download Failed', err.response?.data?.message || 'Failed to download drive tracker.', 'error');
    }
  };

  // Communication 3-Channels State
  const [selectedChannel, setSelectedChannel] = useState('general'); // general | drive_announcements | drive_queries
  const [channelMessages, setChannelMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [newMsgSubject, setNewMsgSubject] = useState('');
  const [newMsgContent, setNewMsgContent] = useState('');
  const [newMsgDriveId, setNewMsgDriveId] = useState('');
  const [replyTextMap, setReplyTextMap] = useState({});

  // Ticket Support State
  const [ticketsList, setTicketsList] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [showCreateTicketModal, setShowCreateTicketModal] = useState(false);
  const [ticketForm, setTicketForm] = useState({
    ticketType: 'feature_modification',
    category: 'Analytics/Dashboard',
    priority: 'Medium',
    subject: '',
    description: '',
  });

  // 1. Initial Load: Check Policy & Analytics
  const loadPolicy = async () => {
    try {
      const res = await placementAPI.getPolicy({ batch: filterBatch });
      if (res.data.success) {
        setPolicy(res.data.policy);
        if (!res.data.isConfigured) {
          setShowPolicyModal(true);
        } else {
          setPolicyForm(res.data.policy);
        }
      }
    } catch (err) {
      console.error('Failed to load policy:', err);
    }
  };

  const loadAnalytics = async () => {
    setLoadingAnalytics(true);
    try {
      const params = {
        batch: filterBatch,
        department: filterDept,
        cgpaBracket: filterCgpa,
        isPlaced: filterPlaced,
        placementType: filterPlacementType,
        arrearFilter: filterArrears,
        search: filterSearch,
      };
      const res = await placementAPI.getAnalytics(params);
      if (res.data.success) {
        setAnalytics(res.data);
      }
    } catch (err) {
      console.error('Failed to load placement analytics:', err);
    } finally {
      setLoadingAnalytics(false);
    }
  };

  const loadDrives = async () => {
    setLoadingDrives(true);
    try {
      const res = await placementAPI.getDrives();
      if (res.data.success) {
        setDrivesList(res.data.drives);
      }
    } catch (err) {
      console.error('Failed to load drives:', err);
    } finally {
      setLoadingDrives(false);
    }
  };

  const loadUnwillingnessSubmissions = async () => {
    setLoadingUnwillingness(true);
    try {
      const formRes = await placementAPI.getUnwillingnessForm();
      if (formRes.data.success && formRes.data.form) {
        setUnwillingnessForm(formRes.data.form);
        const f = formRes.data.form;
        if (f.customFields && f.customFields.length > 0) {
          setUnwillingnessBuilderForm({
            title: f.title || 'Placement Unwillingness Undertaking & Documentation Form',
            instructions: f.instructions || '',
            deadline: f.deadline ? f.deadline.split('T')[0] : '',
            customFields: f.customFields,
          });
        }
      }
      const subsRes = await placementAPI.getUnwillingnessSubmissions({
        department: unwillingnessDeptFilter,
        careerGoalChoice: unwillingnessTypeFilter,
      });
      if (subsRes.data.success) {
        setUnwillingnessSubmissions(subsRes.data.submissions);
      }
    } catch (err) {
      console.error('Failed to load unwillingness records:', err);
    } finally {
      setLoadingUnwillingness(false);
    }
  };

  const loadChannelMessages = async () => {
    setLoadingMessages(true);
    try {
      const res = await placementAPI.getChannelMessages({ channel: selectedChannel });
      if (res.data.success) {
        setChannelMessages(res.data.messages);
      }
    } catch (err) {
      console.error('Failed to load channel messages:', err);
    } finally {
      setLoadingMessages(false);
    }
  };

  const loadTickets = async () => {
    setLoadingTickets(true);
    try {
      const res = await ticketAPI.getTickets();
      if (res.data.success) {
        setTicketsList(res.data.tickets);
      }
    } catch (err) {
      console.error('Failed to load tickets:', err);
    } finally {
      setLoadingTickets(false);
    }
  };

  useEffect(() => {
    loadPolicy();
    loadOfferLetterCount();
  }, []);

  useEffect(() => {
    if (activeTab === 'analytics') loadAnalytics();
    if (activeTab === 'drives') loadDrives();
    if (activeTab === 'students') {
      if (!analytics) loadAnalytics();
      loadOfferLetterCount();
    }
    if (activeTab === 'unwillingness') loadUnwillingnessSubmissions();
    if (activeTab === 'communication') loadChannelMessages();
    if (activeTab === 'tickets') loadTickets();
  }, [activeTab, selectedChannel, unwillingnessDeptFilter, unwillingnessTypeFilter]);

  // Policy Save Handler
  const handleSavePolicy = async (e) => {
    e.preventDefault();
    try {
      const res = await placementAPI.savePolicy(policyForm);
      if (res.data.success) {
        setPolicy(res.data.policy);
        setShowPolicyModal(false);
        Swal.fire({
          icon: 'success',
          title: 'Policy Configured',
          text: 'Post-placement eligibility criteria is now active.',
          timer: 1800,
          showConfirmButton: false,
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to save policy', 'error');
    }
  };

  // Create / Edit Drive Handler
  const handleCreateDrive = async (e) => {
    e.preventDefault();
    try {
      let res;
      if (editingDrive) {
        res = await placementAPI.updateDrive(editingDrive._id, driveForm);
      } else {
        res = await placementAPI.createDrive(driveForm);
      }

      if (res.data.success) {
        setShowCreateDriveModal(false);
        setEditingDrive(null);
        loadDrives();
        Swal.fire({
          icon: 'success',
          title: editingDrive ? 'Drive Updated!' : 'Placement Drive Posted!',
          text: `${driveForm.companyName} has been ${editingDrive ? 'updated' : 'published'} successfully.`,
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to save drive', 'error');
    }
  };

  const handleOpenCreateDrive = () => {
    setEditingDrive(null);
    setDriveForm({
      ...defaultDriveForm,
      roles: defaultDriveForm.roles.map((r) => ({ ...r })),
      rounds: defaultDriveForm.rounds.map((r) => ({ ...r })),
      customFormFields: [],
      volunteers: [],
    });
    setShowCreateDriveModal(true);
  };

  const handleOpenEditDrive = (drive) => {
    setEditingDrive(drive);
    setDriveForm({
      companyName: drive.companyName || '',
      jobLocation: drive.jobLocation || '',
      companyDescription: drive.companyDescription || '',
      eligibleDepartments: drive.eligibleDepartments || drive.departmentsEligible || ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'],
      offerType: drive.offerType || 'Full Time',
      internshipDurationMonths: drive.internshipDurationMonths || 0,
      stipend: drive.stipend || '',
      minCGPA: drive.minCGPA || 0,
      standingArrearsAllowed: Boolean(drive.standingArrearsAllowed),
      maxStandingArrears: drive.maxStandingArrears || 0,
      historyArrearsAllowed: Boolean(drive.historyArrearsAllowed),
      maxHistoryArrears: drive.maxHistoryArrears || 0,
      optInDeadline: drive.optInDeadline ? new Date(drive.optInDeadline).toISOString().substring(0, 16) : '',
      driveDate: drive.driveDate ? new Date(drive.driveDate).toISOString().substring(0, 16) : '',
      maxRoleChoicesAllowed: drive.maxRoleChoicesAllowed || 1,
      roles: drive.roles?.length > 0 ? drive.roles.map((r) => ({ ...r })) : defaultDriveForm.roles.map((r) => ({ ...r })),
      rounds: drive.rounds?.length > 0 ? drive.rounds.map((r) => ({ ...r })) : defaultDriveForm.rounds.map((r) => ({ ...r })),
      customFormFields: Array.isArray(drive.customFormFields) ? drive.customFormFields.map((c) => ({ ...c })) : [],
      volunteers: Array.isArray(drive.volunteers) ? drive.volunteers : [],
    });
    setShowCreateDriveModal(true);
  };

  // Mark student placed directly from Placement Aspirants tab
  const handleMarkAspirantPlaced = async (st) => {
    const { value: formValues } = await Swal.fire({
      title: `Mark ${st.name} as Placed`,
      html: `
        <div class="text-start">
          <div class="alert alert-info py-2 small mb-3">
            <i class="bi bi-info-circle-fill me-1"></i>
            Marking <strong>${st.name} (${st.rollNumber})</strong> as Placed will automatically prompt them on their dashboard to submit their Offer Letter with these placed details.
          </div>
          <label class="form-label small fw-semibold text-dark mb-1">Company Name *</label>
          <input id="mp-company" class="form-control form-control-sm mb-2" placeholder="e.g. Zoho Corp, TCS, Google" />
          <label class="form-label small fw-semibold text-dark mb-1">Job Role / Designation *</label>
          <input id="mp-role" class="form-control form-control-sm mb-2" value="Software Engineer" />
          <label class="form-label small fw-semibold text-dark mb-1">Package CTC / Stipend *</label>
          <input id="mp-ctc" class="form-control form-control-sm mb-2" value="7.5 LPA" />
          <div class="row g-2">
            <div class="col-6">
              <label class="form-label small fw-semibold text-dark mb-1">Offer Type</label>
              <select id="mp-offertype" class="form-select form-select-sm">
                <option value="Job Offer">Full-Time Job Offer</option>
                <option value="Internship">Internship Only</option>
                <option value="Both">Internship + FTE</option>
              </select>
            </div>
            <div class="col-6">
              <label class="form-label small fw-semibold text-dark mb-1">Placement Mode</label>
              <select id="mp-mode" class="form-select form-select-sm">
                <option value="On-Campus">On-Campus</option>
                <option value="Off-Campus">Off-Campus</option>
              </select>
            </div>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Mark Placed & Request Offer Letter',
      confirmButtonColor: '#16a34a',
      focusConfirm: false,
      preConfirm: () => {
        const companyName = document.getElementById('mp-company').value.trim();
        const jobRole = document.getElementById('mp-role').value.trim();
        const packageCTC = document.getElementById('mp-ctc').value.trim();
        const offerType = document.getElementById('mp-offertype').value;
        const placementType = document.getElementById('mp-mode').value;
        if (!companyName || !jobRole) {
          Swal.showValidationMessage('Company Name and Job Role are required');
          return false;
        }
        return { companyName, jobRole, packageCTC, offerType, placementType };
      },
    });

    if (!formValues) return;

    try {
      const targetId = st._id || st.id || st.userId;
      const res = await placementAPI.markStudentPlaced(targetId, formValues);
      if (res.data.success) {
        Swal.fire({
          icon: 'success',
          title: 'Marked as Placed!',
          text: res.data.message,
        });
        loadAnalytics();
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to mark student placed.', 'error');
    }
  };

  // Bulk Mark Placed via Excel Upload
  const handleBulkPlacementUpload = async (e) => {
    e.preventDefault();
    if (!placementExcelFile) {
      Swal.fire('File Required', 'Please select an Excel (.xlsx, .xls) or CSV file.', 'warning');
      return;
    }
    const formData = new FormData();
    formData.append('file', placementExcelFile);

    setBulkPlacementUploading(true);
    setBulkPlacementResults(null);
    try {
      const res = await placementAPI.bulkMarkStudentsPlaced(formData);
      if (res.data.success) {
        const r = res.data.results;
        setBulkPlacementResults(r);
        loadAnalytics();
        Swal.fire({
          icon: r.placedCount === 0 ? 'warning' : r.failedCount > 0 ? 'info' : 'success',
          title: r.placedCount === 0 ? 'No Students Marked Placed' : 'Placement Excel Processed',
          text: `Rows: ${r.totalRows} | Marked Placed: ${r.placedCount} (${r.offersRecordedCount} offers) | Unplaced Skipped: ${r.unplacedSkippedCount} | Not Found/Errors: ${r.failedCount}`,
        });
      }
    } catch (err) {
      Swal.fire('Upload Failed', err.response?.data?.message || 'Failed to process placement Excel file.', 'error');
    } finally {
      setBulkPlacementUploading(false);
    }
  };

  const handleDownloadBulkPlacementTemplate = async () => {
    try {
      const res = await placementAPI.downloadBulkPlacementTemplate();
      triggerBlobDownload(res.data, 'Bulk_Placement_Update_Template.xlsx');
    } catch (err) {
      Swal.fire('Download Failed', 'Could not download sample placement template.', 'error');
    }
  };

  // Volunteers Management Handlers
  const handleOpenVolunteersModal = async (drive) => {
    setVolunteerDrive(drive);
    setVolunteerSearch('');
    setLoadingVolunteers(true);
    try {
      const res = await placementAPI.getVolunteerCandidates({ search: '' });
      if (res.data.success) {
        setVolunteerCandidates(res.data.candidates || []);
      }
    } catch (err) {
      console.error('Failed to load volunteer candidates:', err);
    } finally {
      setLoadingVolunteers(false);
    }
  };

  const handleSearchVolunteerCandidates = async (search) => {
    setVolunteerSearch(search);
    try {
      const res = await placementAPI.getVolunteerCandidates({ search });
      if (res.data.success) {
        setVolunteerCandidates(res.data.candidates || []);
      }
    } catch (e) {}
  };

  const handleToggleVolunteerForDrive = (student) => {
    if (!volunteerDrive) return;
    const currentVols = Array.isArray(volunteerDrive.volunteers) ? [...volunteerDrive.volunteers] : [];
    const uid = String(student.userId || student.id);
    const existsIdx = currentVols.findIndex((v) => String(v.userId || v.studentId) === uid);
    if (existsIdx > -1) {
      currentVols.splice(existsIdx, 1);
    } else {
      currentVols.push({
        userId: student.userId || student.id,
        studentId: student.id,
        name: student.name,
        rollNumber: student.rollNumber,
        email: student.email,
        department: student.department,
      });
    }
    setVolunteerDrive({ ...volunteerDrive, volunteers: currentVols });
  };

  const handleSaveDriveVolunteers = async () => {
    if (!volunteerDrive) return;
    setSavingVolunteers(true);
    try {
      const res = await placementAPI.updateDriveVolunteers(volunteerDrive._id || volunteerDrive.id, {
        volunteers: volunteerDrive.volunteers || [],
      });
      if (res.data.success) {
        Swal.fire({
          icon: 'success',
          title: 'Volunteers Updated',
          text: res.data.message,
          timer: 1800,
          showConfirmButton: false,
        });
        setVolunteerDrive(null);
        loadDrives();
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to save volunteers', 'error');
    } finally {
      setSavingVolunteers(false);
    }
  };

  const handleDeleteDrive = async (driveId, companyName) => {
    const confirm = await Swal.fire({
      title: `Delete ${companyName}?`,
      text: 'Are you sure you want to delete this placement drive? All opt-ins and round evaluations will be removed.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d33',
      confirmButtonText: 'Yes, Delete Drive',
    });

    if (confirm.isConfirmed) {
      try {
        const res = await placementAPI.deleteDrive(driveId);
        if (res.data.success) {
          Swal.fire('Deleted', res.data.message || 'Drive deleted successfully.', 'success');
          loadDrives();
        }
      } catch (err) {
        Swal.fire('Error', err.response?.data?.message || 'Failed to delete drive', 'error');
      }
    }
  };

  // Open Round Evaluations Modal
  const handleOpenEvaluations = async (drive) => {
    setActiveDriveForEvaluations(drive);
    setLoadingEvaluations(true);
    setShowRoundsEditor(false);
    setEvaluatorRoundTab(drive.rounds?.[0]?.roundNumber || 1);
    setSelectedEvalStudentIds([]);
    try {
      const res = await placementAPI.getEvaluations(drive._id);
      if (res.data.success) {
        setEvaluationData(res.data);
        setEditableRounds(res.data.rounds || drive.rounds || []);
        if (res.data.rounds?.length > 0) {
          setEvaluatorRoundTab(res.data.rounds[0].roundNumber);
        }
      }
    } catch (err) {
      Swal.fire('Error', 'Failed to load round evaluations', 'error');
    } finally {
      setLoadingEvaluations(false);
    }
  };

  const handleBulkRoundAction = async (roundNumber, status) => {
    if (!activeDriveForEvaluations || selectedEvalStudentIds.length === 0) return;
    setBulkEvaluating(true);
    try {
      const res = await placementAPI.bulkUpdateEvaluations(activeDriveForEvaluations._id, {
        studentIds: selectedEvalStudentIds,
        roundNumber,
        status,
      });
      if (res.data.success) {
        setEvaluationData((prev) => ({ ...prev, evaluations: res.data.evaluations }));
        setSelectedEvalStudentIds([]);
        Swal.fire({
          icon: 'success',
          title: `Marked ${selectedEvalStudentIds.length} Candidate(s) as ${status}`,
          timer: 1400,
          showConfirmButton: false,
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Bulk evaluation update failed', 'error');
    } finally {
      setBulkEvaluating(false);
    }
  };

  // Save Dynamic Rounds of Drive
  const handleSaveDynamicRounds = async () => {
    if (!activeDriveForEvaluations) return;
    if (editableRounds.length === 0) {
      Swal.fire('Required', 'At least one round is required.', 'warning');
      return;
    }

    setSavingRounds(true);
    try {
      const res = await placementAPI.updateDriveRounds(activeDriveForEvaluations._id, {
        rounds: editableRounds,
      });
      if (res.data.success) {
        setEvaluationData({
          ...evaluationData,
          rounds: res.data.rounds,
          evaluations: res.data.evaluations,
        });
        setShowRoundsEditor(false);
        Swal.fire({
          icon: 'success',
          title: 'Rounds Synchronized',
          text: 'Drive rounds updated and synchronized across all candidate evaluations.',
          timer: 1500,
          showConfirmButton: false,
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to save rounds', 'error');
    } finally {
      setSavingRounds(false);
    }
  };

  // Update a Student Round Evaluation
  const handleUpdateStudentRound = async (studentId, roundNumber, status, isFinal = false, defaultRole = '', defaultCTC = '') => {
    if (!activeDriveForEvaluations) return;

    let placedRole = defaultRole;
    let placedCTC = defaultCTC;

    if (status === 'Placed') {
      const { value: formValues } = await Swal.fire({
        title: 'Mark Student as Placed',
        html: `
          <div class="text-start mb-2">
            <label class="form-label small fw-semibold text-muted">Job Role Offered</label>
            <input id="swal-role" class="form-control form-control-sm" value="${defaultRole || activeDriveForEvaluations.roles?.[0]?.roleName || 'Software Engineer'}" />
          </div>
          <div class="text-start">
            <label class="form-label small fw-semibold text-muted">Package CTC (LPA)</label>
            <input id="swal-ctc" class="form-control form-control-sm" value="${defaultCTC || activeDriveForEvaluations.roles?.[0]?.ctc || '7.5 LPA'}" />
          </div>
        `,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: 'Confirm Placement',
        preConfirm: () => {
          return [
            document.getElementById('swal-role').value,
            document.getElementById('swal-ctc').value,
          ];
        },
      });

      if (!formValues) return;
      [placedRole, placedCTC] = formValues;
    }

    try {
      const res = await placementAPI.updateEvaluation(activeDriveForEvaluations._id, {
        studentId,
        roundNumber,
        status,
        isFinalRound: isFinal,
        placedRole,
        placedCTC,
      });
      if (res.data.success) {
        const updatedRes = await placementAPI.getEvaluations(activeDriveForEvaluations._id);
        if (updatedRes.data.success) {
          setEvaluationData(updatedRes.data);
        }
        Swal.fire({
          icon: 'success',
          title: 'Evaluation Updated',
          text: `Outcome marked as ${status}. Dynamic Excels updated.`,
          timer: 1500,
          showConfirmButton: false,
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Update failed', 'error');
    }
  };

  // Save Custom Unwillingness Form Builder
  const handleSaveUnwillingnessForm = async (e) => {
    e.preventDefault();
    setSavingUnwillingnessForm(true);
    try {
      const res = await placementAPI.saveUnwillingnessForm(unwillingnessBuilderForm);
      if (res.data.success) {
        setUnwillingnessForm(res.data.form);
        setShowUnwillingnessBuilder(false);
        Swal.fire({
          icon: 'success',
          title: 'Unwillingness Form Updated',
          text: 'New instructions and undertaking template published for non-placement students.',
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to save form settings', 'error');
    } finally {
      setSavingUnwillingnessForm(false);
    }
  };

  // Permit Placement Switch (Unlock Unwillingness)
  const handlePermitPlacementSwitch = async (submissionId, studentName) => {
    const result = await Swal.fire({
      title: 'Permit Placement Opt-in?',
      html: `Allow <strong>${studentName}</strong> to switch back to Campus Placement? This will unlock their profile and make them eligible for placement drives.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Yes, Permit Switch',
      confirmButtonColor: '#16a34a',
    });

    if (result.isConfirmed) {
      try {
        const res = await placementAPI.permitPlacementSwitch(submissionId);
        if (res.data.success) {
          loadUnwillingnessSubmissions();
          Swal.fire('Permission Granted', res.data.message, 'success');
        }
      } catch (err) {
        Swal.fire('Error', err.response?.data?.message || 'Failed to permit switch', 'error');
      }
    }
  };

  // Send Message in 3-Channels
  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!newMsgSubject.trim() || !newMsgContent.trim()) return;

    try {
      const res = await placementAPI.postChannelMessage({
        channel: selectedChannel,
        driveId: newMsgDriveId || undefined,
        subject: newMsgSubject,
        content: newMsgContent,
      });

      if (res.data.success) {
        setNewMsgSubject('');
        setNewMsgContent('');
        setNewMsgDriveId('');
        loadChannelMessages();
        Swal.fire({
          icon: 'success',
          title: 'Message Posted',
          text: `Message published to ${selectedChannel.replace('_', ' ')}.`,
          timer: 1500,
          showConfirmButton: false,
        });
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to post message', 'error');
    }
  };

  // Reply to Message Thread
  const handleReplyMessage = async (msgId) => {
    const replyContent = replyTextMap[msgId];
    if (!replyContent || !replyContent.trim()) return;

    try {
      const res = await placementAPI.replyChannelMessage(msgId, { content: replyContent });
      if (res.data.success) {
        setReplyTextMap({ ...replyTextMap, [msgId]: '' });
        loadChannelMessages();
      }
    } catch (err) {
      Swal.fire('Error', 'Failed to submit reply', 'error');
    }
  };

  // Create Ticket
  const handleCreateTicket = async (e) => {
    e.preventDefault();
    try {
      const res = await ticketAPI.createTicket(ticketForm);
      if (res.data.success) {
        setShowCreateTicketModal(false);
        setTicketForm({
          ticketType: 'feature_modification',
          category: 'Analytics/Dashboard',
          priority: 'Medium',
          subject: '',
          description: '',
        });
        loadTickets();
        Swal.fire('Ticket Raised', res.data.message, 'success');
      }
    } catch (err) {
      Swal.fire('Error', err.response?.data?.message || 'Failed to raise ticket', 'error');
    }
  };

  // Chart Data: Department Placements
  const deptLabels = Object.keys(analytics?.departmentBreakdown || {});
  const deptPlacedCounts = deptLabels.map((d) => analytics.departmentBreakdown[d].placed);
  const deptTotalCounts = deptLabels.map((d) => analytics.departmentBreakdown[d].total);

  const deptChartData = {
    labels: deptLabels,
    datasets: [
      {
        label: 'Placed Students',
        data: deptPlacedCounts,
        backgroundColor: '#16a34a',
      },
      {
        label: 'Total Aspirants',
        data: deptTotalCounts,
        backgroundColor: '#cbd5e1',
      },
    ],
  };

  return (
    <div className="min-vh-100 bg-light">
      <Navbar user={user} activeTab={activeTab} setActiveTab={setActiveTab} />

      {/* TOP SUB-NAVBAR */}
      <div className="bg-white border-bottom shadow-sm px-3 py-2 sticky-top">
        <div className="container-fluid d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div className="btn-group btn-group-sm flex-wrap">
            <button
              className={`btn ${activeTab === 'analytics' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('analytics')}
            >
              <i className="bi bi-graph-up-arrow me-1"></i> Placement Intelligence
            </button>
            <button
              className={`btn ${activeTab === 'drives' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('drives')}
            >
              <i className="bi bi-briefcase-fill me-1"></i> Placement Drives ({drivesList.length})
            </button>
            <button
              className={`btn ${activeTab === 'students' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('students')}
            >
              <i className="bi bi-people-fill me-1"></i> Placement Aspirants
            </button>
            <button
              className={`btn ${activeTab === 'unwillingness' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('unwillingness')}
            >
              <i className="bi bi-file-earmark-lock-fill me-1"></i> Unwillingness Forms
            </button>
            <button
              className={`btn ${activeTab === 'excels' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('excels')}
            >
              <i className="bi bi-file-earmark-excel-fill text-success me-1"></i> Excels Center
            </button>
            <button
              className={`btn ${activeTab === 'communication' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('communication')}
            >
              <i className="bi bi-chat-left-dots-fill me-1"></i> Communication
            </button>
            <button
              className={`btn ${activeTab === 'tickets' ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setActiveTab('tickets')}
            >
              <i className="bi bi-ticket-perforated me-1"></i> Support Desk
            </button>
          </div>

          <div className="d-flex align-items-center gap-2">
            <button
              className="btn btn-sm btn-outline-dark"
              onClick={() => setShowPolicyModal(true)}
              title="Post-placement drive eligibility criteria"
            >
              <i className="bi bi-gear-fill me-1"></i> Criteria Policy {policy && !policy.isConfigured && <span className="badge bg-danger ms-1">Pending</span>}
            </button>
            {activeTab === 'analytics' && (
              <button
                className="btn btn-sm btn-outline-primary"
                onClick={() => setShowFloatingWindow(!showFloatingWindow)}
                title="Toggle Student Records Floating Window"
              >
                <i className="bi bi-window-stack me-1"></i> Student Records Window
              </button>
            )}
          </div>
        </div>
      </div>

      {/* MAIN CONTAINER */}
      <div className="container-fluid px-3 px-md-4 py-3">

        {/* POLICY PENDING WARNING BANNER */}
        {policy && !policy.isConfigured && (
          <div className="alert alert-warning border-warning shadow-sm d-flex justify-content-between align-items-center mb-3">
            <div>
              <i className="bi bi-exclamation-triangle-fill text-warning me-2"></i>
              <strong>Action Required:</strong> Post-placement drive policy criteria has not been configured for batch {filterBatch}. Please configure multiplier and dream rules.
            </div>
            <button className="btn btn-warning btn-sm fw-bold" onClick={() => setShowPolicyModal(true)}>
              Configure Criteria
            </button>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 1: PLACEMENT INTELLIGENCE & ANALYTICS */}
        {/* ======================================================== */}
        {activeTab === 'analytics' && (
          <div className="space-y-4">
            {/* KPI METRIC CARDS - PLACEMENT ONLY */}
            <div className="row g-3 mb-3">
              <div className="col-6 col-md-3">
                <div className="card shadow-sm border-0 border-start border-primary border-4 p-3 bg-white h-100">
                  <span className="text-muted small fw-bold text-uppercase">Placement Aspirants</span>
                  <h3 className="fw-bold text-primary mb-0 mt-1">{analytics?.metrics?.totalAspirants || 0}</h3>
                  <small className="text-muted">Opted for campus placement</small>
                </div>
              </div>
              <div className="col-6 col-md-3">
                <div className="card shadow-sm border-0 border-start border-success border-4 p-3 bg-white h-100">
                  <span className="text-muted small fw-bold text-uppercase">Placed / Rate</span>
                  <div className="d-flex align-items-baseline gap-2 mt-1">
                    <h3 className="fw-bold text-success mb-0">{analytics?.metrics?.totalPlaced || 0}</h3>
                    <span className="badge bg-success-subtle text-success fs-6">
                      {analytics?.metrics?.placementRate || 0}%
                    </span>
                  </div>
                  <small className="text-muted">{analytics?.metrics?.totalUnplaced || 0} currently unplaced</small>
                </div>
              </div>
              <div className="col-6 col-md-3">
                <div className="card shadow-sm border-0 border-start border-info border-4 p-3 bg-white h-100">
                  <span className="text-muted small fw-bold text-uppercase">Average CTC</span>
                  <h3 className="fw-bold text-info text-dark mb-0 mt-1">{analytics?.metrics?.avgCtc || 0} LPA</h3>
                  <small className="text-muted">Median: {analytics?.metrics?.medianCtc || 0} LPA</small>
                </div>
              </div>
              <div className="col-6 col-md-3">
                <div className="card shadow-sm border-0 border-start border-warning border-4 p-3 bg-white h-100">
                  <span className="text-muted small fw-bold text-uppercase">Highest CTC</span>
                  <h3 className="fw-bold text-warning mb-0 mt-1">{analytics?.metrics?.highestCtc || 0} LPA</h3>
                  <small className="text-muted">{analytics?.metrics?.activeDrives || 0} active drives</small>
                </div>
              </div>
            </div>

            {/* DYNAMIC PLACEMENT FILTER TOOLBAR */}
            <div className="card shadow-sm border-0 rounded-3 mb-4">
              <div className="card-header bg-white py-3 border-bottom d-flex justify-content-between align-items-center">
                <h6 className="fw-bold mb-0 text-slate-800">
                  <i className="bi bi-funnel-fill text-primary me-2"></i> Placement Intelligence Filters
                </h6>
                <div className="d-flex align-items-center gap-2">
                  <button
                    className="btn btn-primary btn-sm fw-semibold"
                    onClick={loadAnalytics}
                  >
                    <i className="bi bi-funnel-fill me-1"></i> Apply Filters
                  </button>
                  <button
                    className="btn btn-outline-secondary btn-sm"
                    onClick={() => {
                      setFilterBatch('2023-2027');
                      setFilterDept('all');
                      setFilterCgpa('all');
                      setFilterPlaced('all');
                      setFilterPlacementType('all');
                      setFilterArrears('all');
                      setFilterSearch('');
                      loadAnalytics();
                    }}
                  >
                    <i className="bi bi-arrow-counterclockwise me-1"></i> Reset Filters
                  </button>
                </div>
              </div>
              <div className="card-body p-3 bg-light">
                <div className="row g-2">
                  <div className="col-6 col-md-2">
                    <label className="form-label small fw-semibold text-muted mb-1">Batch / Year</label>
                    <select
                      className="form-select form-select-sm"
                      value={filterBatch}
                      onChange={(e) => setFilterBatch(e.target.value)}
                    >
                      <option value="all">All Batches</option>
                      {BATCH_OPTIONS.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-6 col-md-2">
                    <label className="form-label small fw-semibold text-muted mb-1">Department</label>
                    <select
                      className="form-select form-select-sm"
                      value={filterDept}
                      onChange={(e) => setFilterDept(e.target.value)}
                    >
                      <option value="all">All Departments</option>
                      {DEPARTMENT_OPTIONS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-6 col-md-2">
                    <label className="form-label small fw-semibold text-muted mb-1">CGPA Range</label>
                    <select
                      className="form-select form-select-sm"
                      value={filterCgpa}
                      onChange={(e) => setFilterCgpa(e.target.value)}
                    >
                      <option value="all">All CGPA</option>
                      <option value="9-10">&ge; 9.0 CGPA</option>
                      <option value="8-8.99">8.0 - 8.99 CGPA</option>
                      <option value="7-7.99">7.0 - 7.99 CGPA</option>
                      <option value="6-6.99">6.0 - 6.99 CGPA</option>
                      <option value="below-6">&lt; 6.0 CGPA</option>
                    </select>
                  </div>
                  <div className="col-6 col-md-2">
                    <label className="form-label small fw-semibold text-muted mb-1">Placement Status</label>
                    <select
                      className="form-select form-select-sm"
                      value={filterPlaced}
                      onChange={(e) => setFilterPlaced(e.target.value)}
                    >
                      <option value="all">All Statuses</option>
                      <option value="true">Placed Only</option>
                      <option value="false">Unplaced Only</option>
                    </select>
                  </div>
                  <div className="col-6 col-md-2">
                    <label className="form-label small fw-semibold text-muted mb-1">Arrears</label>
                    <select
                      className="form-select form-select-sm"
                      value={filterArrears}
                      onChange={(e) => setFilterArrears(e.target.value)}
                    >
                      <option value="all">All Arrear Records</option>
                      <option value="zero_standing">0 Standing Arrears</option>
                      <option value="has_standing">Has Standing Arrears</option>
                      <option value="history_cleared">History of Cleared Arrears</option>
                    </select>
                  </div>
                  <div className="col-12 col-md-2">
                    <label className="form-label small fw-semibold text-muted mb-1">Search Student</label>
                    <div className="input-group input-group-sm">
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Roll #, Name..."
                        value={filterSearch}
                        onChange={(e) => setFilterSearch(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && loadAnalytics()}
                      />
                      <button className="btn btn-primary" onClick={loadAnalytics}>
                        <i className="bi bi-search"></i>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* CHARTS ROW */}
            <div className="row g-3">
              <div className="col-12 col-lg-8">
                <div className="card shadow-sm border-0 rounded-3 p-3 bg-white h-100">
                  <h6 className="fw-bold text-dark mb-3">
                    <i className="bi bi-bar-chart-fill text-primary me-2"></i> Department-wise Placement Statistics
                  </h6>
                  <div style={{ minHeight: '260px' }}>
                    <Bar
                      data={deptChartData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { position: 'top' } },
                      }}
                    />
                  </div>
                </div>
              </div>
              <div className="col-12 col-lg-4">
                <div className="card shadow-sm border-0 rounded-3 p-3 bg-white h-100">
                  <h6 className="fw-bold text-dark mb-3">
                    <i className="bi bi-trophy-fill text-warning me-2"></i> Top Recruiting Companies
                  </h6>
                  <ul className="list-group list-group-flush">
                    {(analytics?.companyLeaderboard || []).length === 0 ? (
                      <li className="list-group-item text-muted small py-3">No placements recorded yet.</li>
                    ) : (
                      analytics.companyLeaderboard.map((item, idx) => (
                        <li key={idx} className="list-group-item d-flex justify-content-between align-items-center px-0 py-2">
                          <span className="fw-semibold text-dark">{item.company}</span>
                          <span className="badge bg-primary rounded-pill">{item.count} offers</span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 2: PLACEMENT DRIVES (CRUD + ROUNDS) */}
        {/* ======================================================== */}
        {activeTab === 'drives' && (
          <div className="space-y-4">
            <div className="card shadow-sm border-0 rounded-3">
              <div className="card-header bg-white py-3 border-bottom d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <h5 className="fw-bold mb-0 text-slate-800">
                    <i className="bi bi-briefcase-fill text-primary me-2"></i> Campus Placement Drives & Rounds Evaluator
                  </h5>
                  <small className="text-muted">Manage college-wide recruitment drives, configure offer types, and evaluate rounds.</small>
                </div>
                <div className="d-flex gap-2">
                  <button className="btn btn-outline-primary btn-sm" onClick={loadDrives}>
                    <i className="bi bi-arrow-clockwise me-1"></i> Refresh
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={handleOpenCreateDrive}>
                    <i className="bi bi-plus-lg me-1"></i> Create Placement Drive
                  </button>
                </div>
              </div>

              {/* Drives Table / Cards */}
              <div className="p-3">
                {loadingDrives ? (
                  <div className="text-center py-5 text-muted">Loading drives...</div>
                ) : drivesList.length === 0 ? (
                  <div className="text-center py-5 text-muted">No placement drives posted yet.</div>
                ) : (
                  <div className="row g-3">
                    {drivesList.map((d) => (
                      <div key={d._id} className="col-12 col-lg-6">
                        <div className="card shadow-sm border rounded-3 p-3 bg-white h-100">
                          <div className="d-flex justify-content-between align-items-start mb-2">
                            <div>
                              <h5 className="fw-bold text-dark mb-1">{d.companyName}</h5>
                              <span className="badge bg-primary-subtle text-primary border border-primary me-2">
                                {d.offerType}
                              </span>
                              <span className="text-muted small">
                                <i className="bi bi-geo-alt me-1"></i> {d.jobLocation}
                              </span>
                            </div>
                            <span className={`badge ${d.status === 'Active' ? 'bg-success' : 'bg-secondary'}`}>
                              {d.status}
                            </span>
                          </div>

                          <div className="small text-muted mb-2">
                            <strong>Eligible Depts:</strong> {(d.eligibleDepartments || []).join(', ')}
                          </div>
                          <div className="small text-muted mb-2">
                            <strong>Roles & Package:</strong> {(d.roles || []).map((r) => `${r.roleName} (${r.ctc})`).join('; ')}
                          </div>
                          {d.offerType.includes('Intern') && (
                            <div className="small text-muted mb-2">
                              <strong>Intern Duration:</strong> {d.internshipDurationMonths} months | <strong>Stipend:</strong> {d.stipend || 'Unspecified'}
                            </div>
                          )}
                          <div className="small text-muted mb-3">
                            <strong>Opt-in Deadline:</strong> {new Date(d.optInDeadline).toLocaleString()}
                          </div>

                          <div className="d-flex justify-content-between align-items-center pt-2 border-top mt-auto flex-wrap gap-2">
                            <div className="d-flex align-items-center gap-2 small fw-semibold text-secondary">
                              <span><i className="bi bi-people me-1"></i> {(d.optIns || []).filter((o) => o.status === 'Opted-In').length} Opted-In</span>
                              <span className="badge bg-info-subtle text-info border border-info-subtle">
                                {(d.volunteers || []).length} Volunteer{(d.volunteers || []).length === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="btn-group btn-group-sm">
                              <button
                                className="btn btn-outline-info"
                                onClick={() => handleOpenVolunteersModal(d)}
                                title="Assign Student Placement Volunteers to track rounds"
                              >
                                <i className="bi bi-person-badge me-1"></i> Volunteers
                              </button>
                              <button
                                className="btn btn-outline-success"
                                onClick={() => handleDownloadDriveTracker(d._id, d.companyName)}
                                title="Download Comprehensive Excel Tracker (Eligible, Opted, Rounds, Placed)"
                              >
                                <i className="bi bi-file-earmark-excel-fill me-1"></i> Excel Tracker
                              </button>
                              <button
                                className="btn btn-primary"
                                onClick={() => handleOpenEvaluations(d)}
                              >
                                <i className="bi bi-list-check me-1"></i> Rounds Evaluator
                              </button>
                              <button
                                className="btn btn-outline-secondary"
                                onClick={() => handleOpenEditDrive(d)}
                                title="Edit Drive Details"
                              >
                                <i className="bi bi-pencil"></i> Edit
                              </button>
                              <button
                                className="btn btn-outline-danger"
                                onClick={() => handleDeleteDrive(d._id, d.companyName)}
                                title="Delete Drive"
                              >
                                <i className="bi bi-trash"></i>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 3: PLACEMENT ASPIRANTS DIRECTORY */}
        {/* ======================================================== */}
        {activeTab === 'students' && (
          <div className="card shadow-sm border-0 rounded-3">
            <div className="card-header bg-white py-3 border-bottom d-flex justify-content-between align-items-center">
              <div>
                <h5 className="fw-bold mb-0 text-slate-800">
                  <i className="bi bi-people-fill text-primary me-2"></i> Campus Placement Aspirants
                </h5>
                <small className="text-muted">Showing students opted for Placement, ordered by Roll Number by default.</small>
              </div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <button
                  className="btn btn-outline-success btn-sm fw-semibold d-flex align-items-center gap-1 shadow-sm"
                  onClick={() => {
                    setPlacementExcelFile(null);
                    setBulkPlacementResults(null);
                    setShowBulkPlacementModal(true);
                  }}
                  title="Upload Excel sheet to bulk match and mark students as Placed"
                >
                  <i className="bi bi-cloud-arrow-up-fill"></i>
                  <span>Upload Placement Excel</span>
                </button>
                <button
                  className="btn btn-success btn-sm text-white fw-semibold d-flex align-items-center gap-1 shadow-sm"
                  onClick={() => setShowOfferLettersModal(true)}
                  title="Verify and manage student internship and job offer letters"
                >
                  <i className="bi bi-file-earmark-check-fill"></i>
                  <span>Offer Letters & Verification</span>
                  {offerLetterCount > 0 && (
                    <span className="badge bg-white text-success rounded-pill ms-1">{offerLetterCount}</span>
                  )}
                </button>
                <button className="btn btn-outline-primary btn-sm" onClick={loadAnalytics}>
                  <i className="bi bi-arrow-clockwise me-1"></i> Refresh
                </button>
              </div>
            </div>

            {/* Aspirants Filter Controls */}
            <div className="card-body p-3 bg-light border-bottom">
              <div className="row g-2">
                <div className="col-6 col-md-3">
                  <select
                    className="form-select form-select-sm"
                    value={aspirantDeptFilter}
                    onChange={(e) => setAspirantDeptFilter(e.target.value)}
                  >
                    <option value="all">All Departments</option>
                    {DEPARTMENT_OPTIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div className="col-6 col-md-2">
                  <select
                    className="form-select form-select-sm"
                    value={aspirantCgpaFilter}
                    onChange={(e) => setAspirantCgpaFilter(e.target.value)}
                  >
                    <option value="all">All CGPA</option>
                    <option value="9">&ge; 9.0 CGPA</option>
                    <option value="8">&ge; 8.0 CGPA</option>
                    <option value="7">&ge; 7.0 CGPA</option>
                    <option value="6">&ge; 6.0 CGPA</option>
                  </select>
                </div>
                <div className="col-6 col-md-2">
                  <select
                    className="form-select form-select-sm"
                    value={aspirantPlacedFilter}
                    onChange={(e) => setAspirantPlacedFilter(e.target.value)}
                  >
                    <option value="all">All Statuses</option>
                    <option value="placed">Placed Only</option>
                    <option value="unplaced">Unplaced Only</option>
                  </select>
                </div>
                <div className="col-12 col-md-3">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Search Roll #, Name..."
                    value={aspirantSearch}
                    onChange={(e) => setAspirantSearch(e.target.value)}
                  />
                </div>
                <div className="col-12 col-md-2 text-end">
                  <button
                    className="btn btn-sm btn-outline-secondary w-100"
                    onClick={() => {
                      setAspirantDeptFilter('all');
                      setAspirantCgpaFilter('all');
                      setAspirantPlacedFilter('all');
                      setAspirantSearch('');
                    }}
                  >
                    Reset
                  </button>
                </div>
              </div>
            </div>

            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light text-muted small text-uppercase">
                  <tr>
                    <th>Roll Number</th>
                    <th>Student Name</th>
                    <th>Dept & Sec</th>
                    <th>CGPA</th>
                    <th>Standing Arrears</th>
                    <th>Placement Status</th>
                    <th>Placed Role & Package</th>
                    <th className="text-end">Profile</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const filteredAspirants = (analytics?.students || []).filter((st) => {
                      if (aspirantDeptFilter !== 'all' && (st.department || '').toUpperCase() !== aspirantDeptFilter.toUpperCase()) return false;
                      if (aspirantCgpaFilter !== 'all' && (st.currentCGPA || 0) < Number(aspirantCgpaFilter)) return false;
                      if (aspirantPlacedFilter === 'placed' && !st.placementStatus?.isPlaced && st.isPlaced !== 'Yes') return false;
                      if (aspirantPlacedFilter === 'unplaced' && (st.placementStatus?.isPlaced || st.isPlaced === 'Yes')) return false;
                      if (aspirantSearch.trim()) {
                        const q = aspirantSearch.trim().toLowerCase();
                        const match = (st.name || '').toLowerCase().includes(q) || (st.rollNumber || '').toLowerCase().includes(q);
                        if (!match) return false;
                      }
                      return true;
                    });

                    if (filteredAspirants.length === 0) {
                      return <tr><td colSpan="8" className="text-center py-5 text-muted">No placement aspirants found matching filters.</td></tr>;
                    }

                    return filteredAspirants.map((st) => (
                      <tr key={st._id}>
                        <td className="fw-bold font-monospace text-primary">{st.rollNumber}</td>
                        <td className="fw-semibold text-dark">{st.name}</td>
                        <td>{st.department} - {st.section}</td>
                        <td className="fw-bold">{st.currentCGPA?.toFixed(2)}</td>
                        <td>
                          <span className={`badge ${st.standingArrearsCount > 0 ? 'bg-danger' : 'bg-success'}`}>
                            {st.standingArrearsCount} Standing
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${st.placementStatus?.isPlaced || st.isPlaced === 'Yes' ? 'bg-success' : 'bg-secondary'}`}>
                            {st.placementStatus?.isPlaced || st.isPlaced === 'Yes' ? 'Placed' : 'Unplaced'}
                          </span>
                        </td>
                        <td className="small">
                          {st.placementStatus?.isPlaced || st.isPlaced === 'Yes'
                            ? `${st.placementStatus?.companyName || st.placedCompany} (${st.placementStatus?.packageCTC || st.salaryPackage} LPA)`
                            : '-'}
                        </td>
                        <td className="text-end">
                          <div className="btn-group btn-group-sm">
                            {!(st.placementStatus?.isPlaced || st.isPlaced === 'Yes') && (
                              <button
                                className="btn btn-success fw-semibold"
                                onClick={() => handleMarkAspirantPlaced(st)}
                                title="Mark student as Placed and automatically prompt offer letter upload"
                              >
                                <i className="bi bi-award-fill me-1"></i> Mark Placed
                              </button>
                            )}
                            <button
                              className="btn btn-outline-secondary"
                              onClick={() => setSelectedStudentForView(st)}
                            >
                              <i className="bi bi-eye me-1"></i> View
                            </button>
                          </div>
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 4: UNWILLINGNESS FORMS & APPROVALS */}
        {/* ======================================================== */}
        {activeTab === 'unwillingness' && (
          <div className="space-y-4">
            <div className="card shadow-sm border-0 rounded-3">
              <div className="card-header bg-white py-3 border-bottom d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <h5 className="fw-bold mb-0 text-slate-800">
                    <i className="bi bi-file-earmark-lock-fill text-danger me-2"></i> Placement Unwillingness Undertakings
                  </h5>
                  <small className="text-muted">Mandatory undertakings from students opting for Higher Studies or Entrepreneurship. Choices are locked until explicitly unlocked.</small>
                </div>
                <div className="d-flex gap-2">
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => setShowUnwillingnessBuilder(!showUnwillingnessBuilder)}
                  >
                    <i className="bi bi-pencil-square me-1"></i> Form Builder & Guidelines
                  </button>
                  <a
                    href="/api/excels/5-unwillingness-and-placed"
                    download
                    className="btn btn-outline-success btn-sm"
                  >
                    <i className="bi bi-file-earmark-excel me-1"></i> Download Unwillingness Excel
                  </a>
                  <button className="btn btn-outline-primary btn-sm" onClick={loadUnwillingnessSubmissions}>
                    <i className="bi bi-arrow-clockwise me-1"></i> Refresh
                  </button>
                </div>
              </div>

              {/* Form Customization Builder Panel */}
              {showUnwillingnessBuilder && (
                <div className="p-4 bg-light border-bottom animate__animated animate__fadeIn">
                  <div className="card shadow-sm border-0 rounded-4 overflow-hidden mb-4">
                    <div style={{ height: '8px', backgroundColor: '#673ab7' }}></div>
                    <div className="card-body p-4">
                      <div className="d-flex justify-content-between align-items-center mb-3">
                        <h5 className="fw-bold text-dark mb-0 d-flex align-items-center gap-2">
                          <i className="bi bi-ui-checks-grid text-primary"></i>
                          Google / Microsoft Form Style Builder & Publisher
                        </h5>
                        <span className="badge bg-purple-subtle text-dark border">Dynamic Online Undertaking</span>
                      </div>
                      <p className="small text-muted mb-4">
                        Build and publish dynamic questionnaires for students who opt for Higher Studies or Entrepreneurship. Published questions appear directly on the student portal.
                      </p>

                      <form onSubmit={handleSaveUnwillingnessForm}>
                        <div className="row g-3 mb-4">
                          <div className="col-md-8">
                            <label className="form-label small fw-semibold">Form Title *</label>
                            <input
                              type="text"
                              className="form-control"
                              value={unwillingnessBuilderForm.title}
                              onChange={(e) => setUnwillingnessBuilderForm({ ...unwillingnessBuilderForm, title: e.target.value })}
                              required
                            />
                          </div>
                          <div className="col-md-4">
                            <label className="form-label small fw-semibold">Submission Deadline (Optional)</label>
                            <input
                              type="date"
                              className="form-control"
                              value={unwillingnessBuilderForm.deadline || ''}
                              onChange={(e) => setUnwillingnessBuilderForm({ ...unwillingnessBuilderForm, deadline: e.target.value })}
                            />
                          </div>
                          <div className="col-12">
                            <label className="form-label small fw-semibold">Form Instructions / Description *</label>
                            <textarea
                              className="form-control"
                              rows="2"
                              value={unwillingnessBuilderForm.instructions}
                              onChange={(e) => setUnwillingnessBuilderForm({ ...unwillingnessBuilderForm, instructions: e.target.value })}
                              required
                            ></textarea>
                          </div>
                        </div>

                        {/* Questions Builder Section */}
                        <div className="mb-4">
                          <div className="d-flex justify-content-between align-items-center mb-3">
                            <h6 className="fw-bold text-dark mb-0">
                              Form Questions ({unwillingnessBuilderForm.customFields?.length || 0})
                            </h6>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary fw-semibold"
                              onClick={handleAddBuilderQuestion}
                            >
                              <i className="bi bi-plus-circle me-1"></i> Add Question
                            </button>
                          </div>

                          <div className="d-flex flex-column gap-3">
                            {(unwillingnessBuilderForm.customFields || []).map((q, qIdx) => (
                              <div key={qIdx} className="card border shadow-sm rounded-3 p-3 bg-white">
                                <div className="row g-3 align-items-center mb-2">
                                  <div className="col-md-7">
                                    <label className="form-label small text-muted mb-1">Question Prompt #{qIdx + 1}</label>
                                    <input
                                      type="text"
                                      className="form-control form-control-sm fw-semibold"
                                      placeholder="e.g. Target University or Startup details"
                                      value={q.fieldLabel}
                                      onChange={(e) => handleUpdateBuilderQuestion(qIdx, 'fieldLabel', e.target.value)}
                                      required
                                    />
                                  </div>
                                  <div className="col-md-3">
                                    <label className="form-label small text-muted mb-1">Question Type</label>
                                    <select
                                      className="form-select form-select-sm"
                                      value={q.fieldType}
                                      onChange={(e) => handleUpdateBuilderQuestion(qIdx, 'fieldType', e.target.value)}
                                    >
                                      <option value="text">Short Answer</option>
                                      <option value="paragraph">Paragraph</option>
                                      <option value="multiple_choice">Multiple Choice (Radio)</option>
                                      <option value="checkboxes">Checkboxes</option>
                                      <option value="dropdown">Dropdown</option>
                                      <option value="number">Number</option>
                                      <option value="link">URL / Link</option>
                                    </select>
                                  </div>
                                  <div className="col-md-2 text-end pt-3">
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-danger"
                                      onClick={() => handleRemoveBuilderQuestion(qIdx)}
                                      title="Delete question"
                                    >
                                      <i className="bi bi-trash"></i>
                                    </button>
                                  </div>
                                </div>

                                {/* Options Builder for Multiple Choice, Checkboxes, Dropdown */}
                                {(q.fieldType === 'multiple_choice' || q.fieldType === 'checkboxes' || q.fieldType === 'dropdown') && (
                                  <div className="bg-light p-3 rounded mb-2">
                                    <div className="small fw-semibold text-muted mb-2">Options:</div>
                                    <div className="d-flex flex-column gap-2 mb-2">
                                      {(q.options || []).map((opt, optIdx) => (
                                        <div key={optIdx} className="input-group input-group-sm" style={{ maxWidth: '450px' }}>
                                          <span className="input-group-text bg-white">
                                            {q.fieldType === 'multiple_choice' ? (
                                              <i className="bi bi-circle"></i>
                                            ) : q.fieldType === 'checkboxes' ? (
                                              <i className="bi bi-square"></i>
                                            ) : (
                                              <i className="bi bi-caret-down"></i>
                                            )}
                                          </span>
                                          <input
                                            type="text"
                                            className="form-control"
                                            value={opt}
                                            onChange={(e) => handleUpdateBuilderOption(qIdx, optIdx, e.target.value)}
                                            placeholder="Option label"
                                            required
                                          />
                                          <button
                                            type="button"
                                            className="btn btn-outline-secondary"
                                            onClick={() => handleRemoveBuilderOption(qIdx, optIdx)}
                                            disabled={(q.options || []).length <= 1}
                                          >
                                            <i className="bi bi-x"></i>
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                    <button
                                      type="button"
                                      className="btn btn-link btn-sm p-0 text-decoration-none"
                                      onClick={() => handleAddBuilderOption(qIdx)}
                                    >
                                      <i className="bi bi-plus-lg me-1"></i> Add option
                                    </button>
                                  </div>
                                )}

                                <div className="d-flex justify-content-between align-items-center pt-2 border-top">
                                  <div className="form-check form-switch small">
                                    <input
                                      className="form-check-input"
                                      type="checkbox"
                                      id={`req_${qIdx}`}
                                      checked={Boolean(q.isRequired)}
                                      onChange={(e) => handleUpdateBuilderQuestion(qIdx, 'isRequired', e.target.checked)}
                                    />
                                    <label className="form-check-label text-muted" htmlFor={`req_${qIdx}`}>
                                      Required question
                                    </label>
                                  </div>
                                  <small className="text-muted">Type: {q.fieldType}</small>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="text-end pt-3 border-top">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm me-2"
                            onClick={() => setShowUnwillingnessBuilder(false)}
                          >
                            Close Builder
                          </button>
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm fw-semibold"
                            style={{ backgroundColor: '#673ab7', borderColor: '#673ab7' }}
                            disabled={savingUnwillingnessForm}
                          >
                            {savingUnwillingnessForm ? 'Publishing...' : 'Publish Form to Students'}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                </div>
              )}

                            {/* Submissions Filter */}
              <div className="p-3 bg-light border-bottom">
                <div className="row g-2">
                  <div className="col-6 col-md-3">
                    <select
                      className="form-select form-select-sm"
                      value={unwillingnessDeptFilter}
                      onChange={(e) => setUnwillingnessDeptFilter(e.target.value)}
                    >
                      <option value="all">All Departments</option>
                      {DEPARTMENT_OPTIONS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-6 col-md-3">
                    <select
                      className="form-select form-select-sm"
                      value={unwillingnessTypeFilter}
                      onChange={(e) => setUnwillingnessTypeFilter(e.target.value)}
                    >
                      <option value="all">All Career Goals</option>
                      <option value="Higher Studies">Higher Studies</option>
                      <option value="Entrepreneurship">Entrepreneurship</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Submissions Table */}
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0">
                  <thead className="table-light text-muted small text-uppercase">
                    <tr>
                      <th>Roll Number</th>
                      <th>Student Name</th>
                      <th>Department</th>
                      <th>Career Path</th>
                      <th>Details / Destination</th>
                      <th>Reason & Attachment</th>
                      <th>Status</th>
                      <th className="text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingUnwillingness ? (
                      <tr><td colSpan="8" className="text-center py-4 text-muted">Loading submissions...</td></tr>
                    ) : unwillingnessSubmissions.length === 0 ? (
                      <tr><td colSpan="8" className="text-center py-5 text-muted">No unwillingness undertakings submitted yet.</td></tr>
                    ) : (
                      unwillingnessSubmissions.map((sub, idx) => {
                        const subKey = sub._id || sub.id || sub.submissionId || sub.studentId || sub.rollNumber || idx;
                        return (
                        <tr key={subKey}>
                          <td className="fw-bold font-monospace text-primary">{sub.rollNumber}</td>
                          <td className="fw-semibold text-dark">{sub.name}</td>
                          <td>{sub.department}</td>
                          <td>
                            <span className={`badge ${sub.careerGoalChoice === 'Higher Studies' ? 'bg-info text-dark' : 'bg-warning text-dark'}`}>
                              {sub.careerGoalChoice}
                            </span>
                          </td>
                          <td className="small" style={{ maxWidth: '250px' }}>
                            {sub.careerGoalChoice === 'Higher Studies'
                              ? `${sub.higherStudiesDetails?.targetDegree || 'Masters'} in ${sub.higherStudiesDetails?.specialization || 'Tech'} (${sub.higherStudiesDetails?.countryPreference || 'India'})`
                              : `${sub.entrepreneurshipDetails?.startupName || 'Startup'} (${sub.entrepreneurshipDetails?.currentStage || 'Idea'})`}
                          </td>
                          <td className="small text-truncate" style={{ maxWidth: '220px' }}>
                            {sub.reasonForUnwillingness}
                          </td>
                          <td>
                            {sub.allowPlacementSwitch ? (
                              <span className="badge bg-success">Permitted to Opt-in</span>
                            ) : sub.isLocked ? (
                              <span className="badge bg-danger">Locked (Unwilling)</span>
                            ) : (
                              <span className="badge bg-secondary">Pending</span>
                            )}
                          </td>
                          <td className="text-end">
                            {!sub.allowPlacementSwitch && (
                              <button
                                className="btn btn-sm btn-outline-success"
                                onClick={() => handlePermitPlacementSwitch(subKey, sub.name)}
                                title="Explicitly permit student to opt back into placement"
                              >
                                <i className="bi bi-unlock me-1"></i> Permit Placement
                              </button>
                            )}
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
        )}

        {/* ======================================================== */}
        {/* TAB 5: 5 INSTITUTIONAL SYSTEM EXCELS CENTER */}
        {/* ======================================================== */}
        {activeTab === 'excels' && (
          <div className="space-y-4">
            <div className="card shadow-sm border-0 rounded-3 mb-4">
              <div className="card-header bg-white py-3 border-bottom">
                <h5 className="fw-bold mb-1 text-slate-800 d-flex align-items-center gap-2">
                  <i className="bi bi-file-earmark-spreadsheet-fill text-success"></i>
                  Institutional System Excels Center
                </h5>
                <small className="text-muted">
                  5 Dynamic System Excels reflecting real-time database updates, sorted by Roll Number ascending.
                </small>
              </div>

              <div className="card-body p-4">
                <div className="row g-4">
                  {/* QS I-GAUGE DATA 2025-26 */}
                  <div className="col-12 col-lg-6">
                    <div className="card shadow-sm border rounded-3 p-3 bg-white h-100 d-flex flex-column">
                      <div className="d-flex align-items-center mb-3">
                        <div className="bg-success-subtle p-3 rounded-circle text-success me-3">
                          <i className="bi bi-file-earmark-check-fill fs-3"></i>
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0">QS I-Gauge Data (2025–26)</h6>
                          <small className="text-muted">Exact template with Placement 1 & 2, Entrepreneurship & Higher Studies</small>
                        </div>
                      </div>
                      <p className="small text-secondary mb-3">
                        Official QS I-Gauge return format with 19 standardized columns. Combines placement salary packages, designation, startup details, target PG/PhD programs, and mentor/coordinator remarks. Non-applicable fields are marked as 'NA'.
                      </p>
                      <div className="mt-auto">
                        <div className="mb-2">
                          <label className="form-label small text-muted mb-1">Department Filter:</label>
                          <select
                            className="form-select form-select-sm"
                            value={excel1Dept}
                            onChange={(e) => setExcel1Dept(e.target.value)}
                          >
                            <option value="all">All College Departments</option>
                            {DEPARTMENT_OPTIONS.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                        </div>
                        <div className="d-flex flex-column gap-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadExcelLive(1, { department: excel1Dept })}
                            className="btn btn-success btn-sm w-100 fw-semibold"
                          >
                            <i className="bi bi-download me-1"></i> Download Live QS I-Gauge Excel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadSampleTemplate('1-qs-gauge')}
                            className="btn btn-outline-secondary btn-sm w-100"
                          >
                            <i className="bi bi-file-earmark-arrow-down me-1"></i> Download Sample Blank Template
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* CUSTOM FILTERED EXCEL */}
                  <div className="col-12 col-lg-6">
                    <div className="card shadow-sm border rounded-3 p-3 bg-white h-100 d-flex flex-column">
                      <div className="d-flex align-items-center mb-3">
                        <div className="bg-primary-subtle p-3 rounded-circle text-primary me-3">
                          <i className="bi bi-sliders fs-3"></i>
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0">Custom Filtered Student Records</h6>
                          <small className="text-muted">Filtered student records with active dashboard filter criteria</small>
                        </div>
                      </div>
                      <p className="small text-secondary mb-3">
                        Exports student profiles matching your current filters (Batch: {filterBatch}, Dept: {filterDept}, CGPA: {filterCgpa}, Status: {filterPlaced}). Customizable column selection with 'NA' for missing attributes.
                      </p>
                      <div className="mt-auto d-flex flex-column gap-2">
                        <button
                          className="btn btn-primary btn-sm w-100 fw-semibold"
                          onClick={() => setShowCustomExportModal(true)}
                        >
                          <i className="bi bi-sliders me-1"></i> Choose Fields & Download Custom Excel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSampleTemplate('2-custom-export')}
                          className="btn btn-outline-secondary btn-sm w-100"
                        >
                          <i className="bi bi-file-earmark-arrow-down me-1"></i> Download Sample Blank Template
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* DRIVE DETAIL WORKBOOK */}
                  <div className="col-12 col-lg-4">
                    <div className="card shadow-sm border rounded-3 p-3 bg-white h-100 d-flex flex-column">
                      <div className="d-flex align-items-center mb-3">
                        <div className="bg-info-subtle p-3 rounded-circle text-info me-3">
                          <i className="bi bi-folder2-open fs-3 text-info"></i>
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0">Drive-Specific Details & Round Analysis</h6>
                          <small className="text-muted">Separate sheet per drive</small>
                        </div>
                      </div>
                      <p className="small text-secondary mb-3">
                        Multi-sheet workbook containing each drive in a dedicated sheet named after the drive. Maintains eligible students with opt-in status (Opted-In, Opted-Out, Removed, Blocked) and round evaluations.
                      </p>
                      <div className="mt-auto d-flex flex-column gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadExcelLive(3)}
                          className="btn btn-outline-primary btn-sm w-100 fw-semibold"
                        >
                          <i className="bi bi-download me-1"></i> Download Drives Analysis Workbook
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSampleTemplate('3-drives-detail')}
                          className="btn btn-outline-secondary btn-sm w-100"
                        >
                          <i className="bi bi-file-earmark-arrow-down me-1"></i> Download Sample Blank Template
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* MASTER PLACEMENT MATRIX */}
                  <div className="col-12 col-lg-4">
                    <div className="card shadow-sm border rounded-3 p-3 bg-white h-100 d-flex flex-column">
                      <div className="d-flex align-items-center mb-3">
                        <div className="bg-warning-subtle p-3 rounded-circle text-warning me-3">
                          <i className="bi bi-grid-3x3-gap-fill fs-3 text-warning"></i>
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0">Master Placement Tracking Matrix</h6>
                          <small className="text-muted">Drives on X-axis, students on Y-axis</small>
                        </div>
                      </div>
                      <p className="small text-secondary mb-3">
                        Comprehensive matrix for placement-opted students. Y-axis: Roll Number, Name, Dept, Email. X-axis: All recruitment drives with Eligible/Not, Opted/Not, Placed/Not, and CTC package.
                      </p>
                      <div className="mt-auto d-flex flex-column gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadExcelLive(4)}
                          className="btn btn-outline-warning btn-sm w-100 fw-semibold text-dark"
                        >
                          <i className="bi bi-download me-1"></i> Download Master Placement Matrix
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSampleTemplate('4-master-tracking')}
                          className="btn btn-outline-secondary btn-sm w-100"
                        >
                          <i className="bi bi-file-earmark-arrow-down me-1"></i> Download Sample Blank Template
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* UNWILLINGNESS & PLACED WORKBOOK */}
                  <div className="col-12 col-lg-4">
                    <div className="card shadow-sm border rounded-3 p-3 bg-white h-100 d-flex flex-column">
                      <div className="d-flex align-items-center mb-3">
                        <div className="bg-danger-subtle p-3 rounded-circle text-danger me-3">
                          <i className="bi bi-layers-fill fs-3 text-danger"></i>
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0">Placement Unwillingness & Placed Students Register</h6>
                          <small className="text-muted">Dual-sheet institutional register</small>
                        </div>
                      </div>
                      <p className="small text-secondary mb-3">
                        Sheet 1: Unwillingness records for Higher Studies and Entrepreneurship students. Sheet 2: Detailed placement records (company, role, CTC, on/off campus, offer types) for placed students.
                      </p>
                      <div className="mt-auto d-flex flex-column gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadExcelLive(5)}
                          className="btn btn-outline-danger btn-sm w-100 fw-semibold"
                        >
                          <i className="bi bi-download me-1"></i> Download Dual Register Excel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSampleTemplate('5-unwillingness-and-placed')}
                          className="btn btn-outline-secondary btn-sm w-100"
                        >
                          <i className="bi bi-file-earmark-arrow-down me-1"></i> Download Sample Blank Template
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 6. DRIVE-SPECIFIC MASTER TRACKER (DEFAULT PER DRIVE) */}
                  <div className="col-12">
                    <div className="card shadow-sm border rounded-3 p-4 bg-white">
                      <div className="d-flex align-items-center mb-3">
                        <div className="bg-emerald-100 p-3 rounded-circle text-emerald-600 me-3">
                          <i className="bi bi-table fs-3"></i>
                        </div>
                        <div>
                          <h6 className="fw-bold text-dark mb-0">Per-Drive Excel Master Tracker (5 Dedicated Sheets)</h6>
                          <small className="text-muted">Auto-generated for each drive: Eligible, Opted, Round Evaluations, & Placed Students</small>
                        </div>
                      </div>
                      <p className="small text-secondary mb-3">
                        Download a complete 5-sheet workbook for any active or completed placement drive containing:
                        (1) Drive Overview & Metric Summary, (2) Eligible Students Roster, (3) Opted-In Students with Roles, (4) Round-by-Round Evaluations, and (5) Officially Placed Students with Package.
                      </p>
                      <div className="row g-2 align-items-center">
                        <div className="col-12 col-md-6">
                          <select
                            className="form-select form-select-sm"
                            value={selectedTrackerDriveId}
                            onChange={(e) => setSelectedTrackerDriveId(e.target.value)}
                          >
                            <option value="">-- Select Drive to Download Tracker --</option>
                            {drivesList.map((d) => (
                              <option key={d._id} value={d._id}>
                                {d.companyName} ({d.offerType} • {d.jobLocation}) - {new Date(d.createdAt).toLocaleDateString()}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-12 col-md-3">
                          <button
                            type="button"
                            className="btn btn-success btn-sm w-100 fw-semibold"
                            disabled={!selectedTrackerDriveId}
                            onClick={() => {
                              const found = drivesList.find((d) => d._id === selectedTrackerDriveId);
                              handleDownloadDriveTracker(selectedTrackerDriveId, found?.companyName || 'Drive');
                            }}
                          >
                            <i className="bi bi-file-earmark-excel-fill me-1"></i> Download Drive Tracker (5 Sheets)
                          </button>
                        </div>
                        <div className="col-12 col-md-3">
                          <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm w-100"
                            onClick={() => handleDownloadSampleTemplate('drive-tracker')}
                          >
                            <i className="bi bi-file-earmark-arrow-down me-1"></i> Download Sample Template
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 6: CENTRALIZED COMMUNICATION HUB */}
        {/* ======================================================== */}
        {activeTab === 'communication' && (
          <CommunicationHub user={currentUser} />
        )}

        {/* ======================================================== */}
        {/* TAB 7: SUPPORT DESK (TICKETS) */}
        {/* ======================================================== */}
        {activeTab === 'tickets' && (
          <TicketSupportCenter user={currentUser} />
        )}

      </div>

      {/* CUSTOM EXCEL FIELD SELECTION MODAL */}
      {showCustomExportModal && (
        <CustomExcelExportModal
          filters={{
            batch: filterBatch,
            department: filterDept,
            cgpaMin: filterCgpa === '9-10' ? 9 : filterCgpa === '8-8.99' ? 8 : 0,
            cgpaMax: filterCgpa === '9-10' ? 10 : filterCgpa === '8-8.99' ? 8.99 : 10,
            isPlaced: filterPlaced,
            placementType: filterPlacementType,
            careerGoal: 'Placement',
            search: filterSearch,
          }}
          totalMatchingCount={analytics?.placementStats?.totalOpted || 0}
          onClose={() => setShowCustomExportModal(false)}
          customExportFn={async ({ filters, fields }) => {
            return await excelAPI.downloadExcel2_Custom({
              ...filters,
              selectedFields: fields,
            });
          }}
        />
      )}

      {/* FLOATING STUDENT RECORDS WINDOW (ONLY VISIBLE ON DASHBOARD TAB) */}
      {activeTab === 'analytics' && (
        <FloatingCohortWindow
          isOpen={showFloatingWindow}
          onClose={() => setShowFloatingWindow(false)}
          onOpen={() => setShowFloatingWindow(true)}
          filteredStudents={analytics?.students || []}
          cohortData={analytics?.students || []}
          onViewStudent={(st) => setSelectedStudentForView(st)}
          onSelectStudent={(idOrSt) => setSelectedStudentForView(idOrSt)}
        />
      )}

      {/* STUDENT PROFILE INSPECTOR MODAL */}
      {selectedStudentForView && (
        <StudentProfileModal
          student={selectedStudentForView}
          onClose={() => setSelectedStudentForView(null)}
        />
      )}

      {/* MODAL: POST-PLACEMENT POLICY CONFIGURATION */}
      {showPolicyModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content shadow border-0">
              <div className="modal-header bg-dark text-white">
                <h5 className="modal-title fw-bold">Post-Placement Drive Policy</h5>
                <button type="button" className="btn-close btn-close-white" onClick={() => setShowPolicyModal(false)}></button>
              </div>
              <form onSubmit={handleSavePolicy}>
                <div className="modal-body p-4">
                  <p className="text-muted small">
                    Configure eligibility criteria for students who have already accepted a placement offer before they can attend new drives.
                  </p>
                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Target Batch</label>
                    <select
                      className="form-select"
                      value={policyForm.batch}
                      onChange={(e) => setPolicyForm({ ...policyForm, batch: e.target.value })}
                    >
                      {BATCH_OPTIONS.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div className="mb-3">
                    <label className="form-label small fw-semibold">CTC Multiplier (e.g. 2 means 2x placed CTC)</label>
                    <input
                      type="number"
                      step="0.1"
                      className="form-control"
                      value={policyForm.ctcMultiplier}
                      onChange={(e) => setPolicyForm({ ...policyForm, ctcMultiplier: parseFloat(e.target.value) })}
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Dream Tier CTC Threshold (LPA)</label>
                    <input
                      type="number"
                      step="0.5"
                      className="form-control"
                      value={policyForm.dreamTierThresholdLpa}
                      onChange={(e) => setPolicyForm({ ...policyForm, dreamTierThresholdLpa: parseFloat(e.target.value) })}
                      required
                    />
                    <small className="text-muted">Students can attend drives offering at or above this CTC regardless of multiplier.</small>
                  </div>
                  <div className="mb-3 form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="allowDreamUpgrade"
                      checked={policyForm.allowDreamUpgrade}
                      onChange={(e) => setPolicyForm({ ...policyForm, allowDreamUpgrade: e.target.checked })}
                    />
                    <label className="form-check-label small fw-semibold" htmlFor="allowDreamUpgrade">
                      Allow Dream Upgrade Option
                    </label>
                  </div>
                </div>
                <div className="modal-footer bg-light">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowPolicyModal(false)}>
                    Close
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Save & Activate Criteria
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CREATE PLACEMENT DRIVE (WITH SCROLLBAR!) */}
      {showCreateDriveModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content shadow border-0" style={{ maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
              <div className="modal-header bg-primary text-white">
                <h5 className="modal-title fw-bold">
                  {editingDrive ? 'Edit Placement Drive' : 'Create Campus Placement Drive'}
                </h5>
                <button
                  type="button"
                  className="btn-close btn-close-white"
                  onClick={() => {
                    setShowCreateDriveModal(false);
                    setEditingDrive(null);
                  }}
                ></button>
              </div>
              <form onSubmit={handleCreateDrive} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {/* Scrollable Modal Body */}
                <div className="modal-body p-4" style={{ overflowY: 'auto' }}>
                  <div className="row g-3 mb-3">
                    <div className="col-12 col-md-6">
                      <label className="form-label small fw-semibold">Company Name *</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Google India"
                        value={driveForm.companyName}
                        onChange={(e) => setDriveForm({ ...driveForm, companyName: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-12 col-md-6">
                      <label className="form-label small fw-semibold">Job Location *</label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Bengaluru / Hyderabad"
                        value={driveForm.jobLocation}
                        onChange={(e) => setDriveForm({ ...driveForm, jobLocation: e.target.value })}
                        required
                      />
                    </div>
                  </div>

                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Company Description</label>
                    <textarea
                      className="form-control"
                      rows="2"
                      placeholder="About company..."
                      value={driveForm.companyDescription}
                      onChange={(e) => setDriveForm({ ...driveForm, companyDescription: e.target.value })}
                    ></textarea>
                  </div>

                  {/* Eligible Departments Selection */}
                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Eligible Departments *</label>
                    <div className="d-flex flex-wrap gap-2">
                      {DEPARTMENT_OPTIONS.map((dept) => {
                        const isChecked = driveForm.eligibleDepartments.includes(dept);
                        return (
                          <label key={dept} className={`badge border p-2 cursor-pointer ${isChecked ? 'bg-primary text-white border-primary' : 'bg-light text-dark'}`}>
                            <input
                              type="checkbox"
                              className="d-none"
                              checked={isChecked}
                              onChange={() => {
                                const newDepts = isChecked
                                  ? driveForm.eligibleDepartments.filter((d) => d !== dept)
                                  : [...driveForm.eligibleDepartments, dept];
                                setDriveForm({ ...driveForm, eligibleDepartments: newDepts });
                              }}
                            />
                            {dept}
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Offer Type Configuration */}
                  <div className="row g-3 mb-3">
                    <div className="col-12 col-md-4">
                      <label className="form-label small fw-semibold">Offer Type</label>
                      <select
                        className="form-select"
                        value={driveForm.offerType}
                        onChange={(e) => setDriveForm({ ...driveForm, offerType: e.target.value })}
                      >
                        <option value="Full Time">Full Time</option>
                        <option value="Intern">Intern</option>
                        <option value="Intern + Full Time">Intern + Full Time</option>
                        <option value="Intern + Conversion Based on Performance">Intern + Conversion Based on Performance</option>
                      </select>
                    </div>
                    {driveForm.offerType.includes('Intern') && (
                      <>
                        <div className="col-6 col-md-4">
                          <label className="form-label small fw-semibold">Internship Months</label>
                          <input
                            type="number"
                            className="form-control"
                            placeholder="e.g. 6"
                            value={driveForm.internshipDurationMonths}
                            onChange={(e) => setDriveForm({ ...driveForm, internshipDurationMonths: e.target.value })}
                          />
                        </div>
                        <div className="col-6 col-md-4">
                          <label className="form-label small fw-semibold">Monthly Stipend</label>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="e.g. ₹35,000 / month"
                            value={driveForm.stipend}
                            onChange={(e) => setDriveForm({ ...driveForm, stipend: e.target.value })}
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Academic Criteria & Deadlines */}
                  <div className="row g-3 mb-3">
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold">Min CGPA Required</label>
                      <input
                        type="number"
                        step="0.1"
                        className="form-control"
                        value={driveForm.minCGPA}
                        onChange={(e) => setDriveForm({ ...driveForm, minCGPA: parseFloat(e.target.value) || 0 })}
                      />
                    </div>
                    <div className="col-6 col-md-3">
                      <label className="form-label small fw-semibold">Max Role Choices</label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        className="form-control"
                        value={driveForm.maxRoleChoicesAllowed || 1}
                        onChange={(e) => setDriveForm({ ...driveForm, maxRoleChoicesAllowed: parseInt(e.target.value, 10) || 1 })}
                      />
                    </div>
                    <div className="col-12 col-md-3">
                      <label className="form-label small fw-semibold">Drive Date (Optional)</label>
                      <input
                        type="datetime-local"
                        className="form-control"
                        value={driveForm.driveDate || ''}
                        onChange={(e) => setDriveForm({ ...driveForm, driveDate: e.target.value })}
                      />
                    </div>
                    <div className="col-12 col-md-3">
                      <label className="form-label small fw-semibold">Opt-in Deadline *</label>
                      <input
                        type="datetime-local"
                        className="form-control"
                        value={driveForm.optInDeadline}
                        onChange={(e) => setDriveForm({ ...driveForm, optInDeadline: e.target.value })}
                        required
                      />
                    </div>
                  </div>

                  {/* Standing & History Arrear Policies */}
                  <div className="row g-3 mb-3 bg-light p-3 rounded border">
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-danger">Standing Arrears Allowed?</label>
                      <div className="d-flex gap-2">
                        <select
                          className="form-select form-select-sm"
                          value={driveForm.standingArrearsAllowed ? 'yes' : 'no'}
                          onChange={(e) => setDriveForm({ ...driveForm, standingArrearsAllowed: e.target.value === 'yes' })}
                        >
                          <option value="no">No Standing Arrears Allowed</option>
                          <option value="yes">Allow Standing Arrears</option>
                        </select>
                        {driveForm.standingArrearsAllowed && (
                          <input
                            type="number"
                            min="0"
                            className="form-control form-control-sm"
                            style={{ width: '90px' }}
                            placeholder="Max"
                            value={driveForm.maxStandingArrears || 0}
                            onChange={(e) => setDriveForm({ ...driveForm, maxStandingArrears: parseInt(e.target.value, 10) || 0 })}
                          />
                        )}
                      </div>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold text-secondary">History of Arrears Allowed?</label>
                      <div className="d-flex gap-2">
                        <select
                          className="form-select form-select-sm"
                          value={driveForm.historyArrearsAllowed ? 'yes' : 'no'}
                          onChange={(e) => setDriveForm({ ...driveForm, historyArrearsAllowed: e.target.value === 'yes' })}
                        >
                          <option value="no">No History Arrears Allowed</option>
                          <option value="yes">Allow History Arrears</option>
                        </select>
                        {driveForm.historyArrearsAllowed && (
                          <input
                            type="number"
                            min="0"
                            className="form-control form-control-sm"
                            style={{ width: '90px' }}
                            placeholder="Max"
                            value={driveForm.maxHistoryArrears || 0}
                            onChange={(e) => setDriveForm({ ...driveForm, maxHistoryArrears: parseInt(e.target.value, 10) || 0 })}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Role Configuration (Multi-Role Builder) */}
                  <div className="border rounded p-3 bg-light mb-3">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <h6 className="fw-bold text-dark mb-0">Job Roles & Eligibility ({driveForm.roles?.length || 0})</h6>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline-primary"
                        onClick={() =>
                          setDriveForm({
                            ...driveForm,
                            roles: [
                              ...(driveForm.roles || []),
                              { roleName: '', ctc: '', minCGPA: driveForm.minCGPA || 6.5, roleDescription: '', roleDuties: '', roleRequirements: '' },
                            ],
                          })
                        }
                      >
                        <i className="bi bi-plus-circle me-1"></i> Add Role
                      </button>
                    </div>
                    <div className="d-flex flex-column gap-2">
                      {(driveForm.roles || []).map((r, rIdx) => (
                        <div key={rIdx} className="p-2 bg-white border rounded">
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="small fw-bold text-muted">Role #{rIdx + 1}</span>
                            {driveForm.roles.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-xs btn-outline-danger py-0"
                                onClick={() => setDriveForm({ ...driveForm, roles: driveForm.roles.filter((_, idx) => idx !== rIdx) })}
                              >
                                <i className="bi bi-trash"></i>
                              </button>
                            )}
                          </div>
                          <div className="row g-2 mb-2">
                            <div className="col-md-5">
                              <label className="form-label small fw-semibold mb-1">Role Name *</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                value={r.roleName || ''}
                                onChange={(e) => {
                                  const copy = [...driveForm.roles];
                                  copy[rIdx] = { ...copy[rIdx], roleName: e.target.value };
                                  setDriveForm({ ...driveForm, roles: copy });
                                }}
                                required
                              />
                            </div>
                            <div className="col-md-4">
                              <label className="form-label small fw-semibold mb-1">CTC (LPA) *</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="e.g. 10 LPA"
                                value={r.ctc || ''}
                                onChange={(e) => {
                                  const copy = [...driveForm.roles];
                                  copy[rIdx] = { ...copy[rIdx], ctc: e.target.value };
                                  setDriveForm({ ...driveForm, roles: copy });
                                }}
                                required
                              />
                            </div>
                            <div className="col-md-3">
                              <label className="form-label small fw-semibold mb-1">Role Min CGPA</label>
                              <input
                                type="number"
                                step="0.1"
                                className="form-control form-control-sm"
                                value={r.minCGPA ?? driveForm.minCGPA ?? 0}
                                onChange={(e) => {
                                  const copy = [...driveForm.roles];
                                  copy[rIdx] = { ...copy[rIdx], minCGPA: parseFloat(e.target.value) || 0 };
                                  setDriveForm({ ...driveForm, roles: copy });
                                }}
                              />
                            </div>
                          </div>
                          <div className="row g-2">
                            <div className="col-md-6">
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="Role Description (optional)"
                                value={r.roleDescription || ''}
                                onChange={(e) => {
                                  const copy = [...driveForm.roles];
                                  copy[rIdx] = { ...copy[rIdx], roleDescription: e.target.value };
                                  setDriveForm({ ...driveForm, roles: copy });
                                }}
                              />
                            </div>
                            <div className="col-md-6">
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="Tech Stack / Requirements (optional)"
                                value={r.roleRequirements || ''}
                                onChange={(e) => {
                                  const copy = [...driveForm.roles];
                                  copy[rIdx] = { ...copy[rIdx], roleRequirements: e.target.value };
                                  setDriveForm({ ...driveForm, roles: copy });
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Recruitment Rounds Builder */}
                  <div className="border rounded p-3 bg-light mb-3">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <h6 className="fw-bold text-dark mb-0">Selection Rounds ({driveForm.rounds?.length || 0})</h6>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline-primary"
                        onClick={() => {
                          const nextNum = (driveForm.rounds?.length || 0) + 1;
                          setDriveForm({
                            ...driveForm,
                            rounds: [...(driveForm.rounds || []), { roundNumber: nextNum, roundName: `Round ${nextNum}` }],
                          });
                        }}
                      >
                        <i className="bi bi-plus-circle me-1"></i> Add Round
                      </button>
                    </div>
                    <div className="row g-2">
                      {(driveForm.rounds || []).map((rnd, idx) => (
                        <div key={idx} className="col-md-6">
                          <div className="input-group input-group-sm">
                            <span className="input-group-text fw-bold">R{idx + 1}</span>
                            <input
                              type="text"
                              className="form-control"
                              value={rnd.roundName}
                              onChange={(e) => {
                                const copy = [...driveForm.rounds];
                                copy[idx] = { ...copy[idx], roundNumber: idx + 1, roundName: e.target.value };
                                setDriveForm({ ...driveForm, rounds: copy });
                              }}
                            />
                            {driveForm.rounds.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-outline-danger"
                                onClick={() => {
                                  const copy = driveForm.rounds
                                    .filter((_, i) => i !== idx)
                                    .map((r, i) => ({ ...r, roundNumber: i + 1 }));
                                  setDriveForm({ ...driveForm, rounds: copy });
                                }}
                              >
                                <i className="bi bi-x"></i>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Custom Opt-In Form Fields */}
                  <div className="border rounded p-3 bg-light">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <h6 className="fw-bold text-dark mb-0">Custom Opt-In Form Fields ({driveForm.customFormFields?.length || 0})</h6>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline-warning text-dark"
                        onClick={() =>
                          setDriveForm({
                            ...driveForm,
                            customFormFields: [
                              ...(driveForm.customFormFields || []),
                              { fieldLabel: '', fieldType: 'text', isRequired: false },
                            ],
                          })
                        }
                      >
                        <i className="bi bi-plus-circle me-1"></i> Add Question
                      </button>
                    </div>
                    {(driveForm.customFormFields || []).length === 0 ? (
                      <small className="text-muted">No extra opt-in fields configured.</small>
                    ) : (
                      <div className="d-flex flex-column gap-2">
                        {driveForm.customFormFields.map((cf, cIdx) => (
                          <div key={cIdx} className="d-flex align-items-center gap-2 bg-white p-2 rounded border">
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="Question label (e.g. GitHub URL)"
                              value={cf.fieldLabel || ''}
                              onChange={(e) => {
                                const copy = [...driveForm.customFormFields];
                                copy[cIdx] = { ...copy[cIdx], fieldLabel: e.target.value };
                                setDriveForm({ ...driveForm, customFormFields: copy });
                              }}
                              required
                            />
                            <select
                              className="form-select form-select-sm"
                              style={{ width: '120px' }}
                              value={cf.fieldType || 'text'}
                              onChange={(e) => {
                                const copy = [...driveForm.customFormFields];
                                copy[cIdx] = { ...copy[cIdx], fieldType: e.target.value };
                                setDriveForm({ ...driveForm, customFormFields: copy });
                              }}
                            >
                              <option value="text">Text</option>
                              <option value="number">Number</option>
                              <option value="url">URL</option>
                              <option value="textarea">Textarea</option>
                            </select>
                            <div className="form-check mb-0 text-nowrap">
                              <input
                                type="checkbox"
                                className="form-check-input"
                                id={`pd_cf_${cIdx}`}
                                checked={Boolean(cf.isRequired)}
                                onChange={(e) => {
                                  const copy = [...driveForm.customFormFields];
                                  copy[cIdx] = { ...copy[cIdx], isRequired: e.target.checked };
                                  setDriveForm({ ...driveForm, customFormFields: copy });
                                }}
                              />
                              <label className="form-check-label small" htmlFor={`pd_cf_${cIdx}`}>Req</label>
                            </div>
                            <button
                              type="button"
                              className="btn btn-xs btn-outline-danger"
                              onClick={() =>
                                setDriveForm({
                                  ...driveForm,
                                  customFormFields: driveForm.customFormFields.filter((_, idx) => idx !== cIdx),
                                })
                              }
                            >
                              <i className="bi bi-trash"></i>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer with Save Buttons */}
                <div className="modal-footer bg-light" style={{ flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setShowCreateDriveModal(false);
                      setEditingDrive(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm px-4">
                    {editingDrive ? 'Update Drive Details' : 'Create & Broadcast Drive'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ROUNDS EVALUATOR */}
      {activeDriveForEvaluations && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
          <div className="modal-dialog modal-dialog-centered modal-xl">
            <div className="modal-content shadow border-0" style={{ maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
              <div className="modal-header bg-dark text-white d-flex justify-content-between align-items-center">
                <div>
                  <h5 className="modal-title fw-bold mb-0">Rounds Evaluator: {activeDriveForEvaluations.companyName}</h5>
                  <span className="small opacity-75">Update round outcomes. Add, modify or rename rounds dynamically.</span>
                </div>
                <div className="d-flex align-items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-success btn-sm text-white fw-semibold"
                    onClick={() => handleDownloadDriveTracker(activeDriveForEvaluations._id, activeDriveForEvaluations.companyName)}
                  >
                    <i className="bi bi-file-earmark-excel-fill me-1"></i> Excel Tracker (5 Sheets)
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-light btn-sm"
                    onClick={() => setShowRoundsEditor(!showRoundsEditor)}
                  >
                    <i className="bi bi-gear-wide-connected me-1"></i> {showRoundsEditor ? 'Hide Rounds Editor' : 'Configure Rounds'}
                  </button>
                  <button type="button" className="btn-close btn-close-white" onClick={() => setActiveDriveForEvaluations(null)}></button>
                </div>
              </div>

              {/* Dynamic Rounds Configuration Sub-Panel */}
              {showRoundsEditor && (
                <div className="p-3 bg-light border-bottom animate__animated animate__fadeIn">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h6 className="fw-bold text-primary mb-0 small">
                      <i className="bi bi-diagram-3-fill me-1"></i> Add / Rename / Reorder Recruitment Rounds
                    </h6>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      onClick={() => {
                        const nextNum = editableRounds.length + 1;
                        setEditableRounds([...editableRounds, { roundNumber: nextNum, roundName: `Round ${nextNum}` }]);
                      }}
                    >
                      <i className="bi bi-plus-circle me-1"></i> Add New Round
                    </button>
                  </div>

                  <div className="row g-2 mb-2">
                    {editableRounds.map((rnd, rIdx) => (
                      <div key={rIdx} className="col-md-4">
                        <div className="input-group input-group-sm">
                          <span className="input-group-text bg-white fw-bold">R{rIdx + 1}</span>
                          <input
                            type="text"
                            className="form-control"
                            value={rnd.roundName}
                            onChange={(e) => {
                              const copy = [...editableRounds];
                              copy[rIdx].roundName = e.target.value;
                              setEditableRounds(copy);
                            }}
                            placeholder="Round name..."
                          />
                          {editableRounds.length > 1 && (
                            <button
                              type="button"
                              className="btn btn-outline-danger"
                              onClick={() => {
                                const copy = editableRounds.filter((_, idx) => idx !== rIdx);
                                setEditableRounds(copy);
                              }}
                              title="Delete Round"
                            >
                              <i className="bi bi-x"></i>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="text-end">
                    <button
                      type="button"
                      className="btn btn-sm btn-success fw-semibold"
                      disabled={savingRounds}
                      onClick={handleSaveDynamicRounds}
                    >
                      {savingRounds ? 'Saving Changes...' : 'Save & Synchronize Rounds Across Candidates'}
                    </button>
                  </div>
                </div>
              )}

              <div className="modal-body p-3" style={{ overflowY: 'auto' }}>
                {loadingEvaluations ? (
                  <div className="text-center py-5 text-muted">Loading evaluation records...</div>
                ) : (() => {
                  const rounds = evaluationData?.rounds || [];
                  const allEvaluations = evaluationData?.evaluations || [];

                  // Progressive Round Filtering:
                  // Round 1 shows all opted-in candidates.
                  // Round k (k > 1) shows ONLY candidates who cleared ALL prior rounds (1 .. k-1)!
                  const getQualifiedForRound = (rndNum) => {
                    if (rndNum === 'matrix' || Number(rndNum) <= 1) return allEvaluations;
                    return allEvaluations.filter((ev) => {
                      for (let r = 1; r < Number(rndNum); r++) {
                        const rndObj = (ev.rounds || []).find((x) => x.roundNumber === r);
                        if (!rndObj || rndObj.status !== 'Passed') return false;
                      }
                      return true;
                    });
                  };

                  const currentRoundList = getQualifiedForRound(evaluatorRoundTab);
                  const activeRoundObj = rounds.find((r) => r.roundNumber === Number(evaluatorRoundTab));
                  const isFinalRoundTab = rounds.length > 0 && Number(evaluatorRoundTab) === rounds[rounds.length - 1].roundNumber;

                  const allVisibleIds = currentRoundList.map((e) => String(e.studentId || e._id));
                  const isAllSelected = allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedEvalStudentIds.includes(id));

                  return (
                    <div>
                      {/* Progressive Round Selector Tabs */}
                      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 pb-2 border-bottom">
                        <div className="nav nav-pills gap-1 flex-wrap">
                          {rounds.map((r) => {
                            const qualified = getQualifiedForRound(r.roundNumber);
                            const passedInThisRound = qualified.filter((ev) =>
                              (ev.rounds || []).some((x) => x.roundNumber === r.roundNumber && x.status === 'Passed')
                            ).length;
                            const isActive = evaluatorRoundTab === r.roundNumber;

                            return (
                              <button
                                key={r.roundNumber}
                                type="button"
                                className={`nav-link btn-sm py-1 px-3 fw-semibold border ${isActive ? 'active shadow-sm' : 'bg-light text-dark'}`}
                                onClick={() => {
                                  setEvaluatorRoundTab(r.roundNumber);
                                  setSelectedEvalStudentIds([]);
                                }}
                              >
                                R{r.roundNumber}: {r.roundName}{' '}
                                <span className={`badge ms-1 ${isActive ? 'bg-white text-primary' : 'bg-secondary text-white'}`}>
                                  {passedInThisRound}/{qualified.length}
                                </span>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            className={`nav-link btn-sm py-1 px-3 fw-semibold border ${evaluatorRoundTab === 'matrix' ? 'active shadow-sm' : 'bg-light text-dark'}`}
                            onClick={() => {
                              setEvaluatorRoundTab('matrix');
                              setSelectedEvalStudentIds([]);
                            }}
                          >
                            <i className="bi bi-grid-3x3-gap me-1"></i> Full Matrix ({allEvaluations.length})
                          </button>
                        </div>

                        {evaluatorRoundTab !== 'matrix' && selectedEvalStudentIds.length > 0 && (
                          <div className="d-flex align-items-center gap-2 bg-primary-subtle px-3 py-1 rounded-pill border border-primary-subtle">
                            <span className="small fw-bold text-primary">{selectedEvalStudentIds.length} Selected:</span>
                            <button
                              type="button"
                              className="btn btn-xs btn-success fw-semibold"
                              disabled={bulkEvaluating}
                              onClick={() => handleBulkRoundAction(Number(evaluatorRoundTab), 'Passed')}
                            >
                              <i className="bi bi-check-lg me-1"></i> Mark Cleared
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs btn-danger fw-semibold"
                              disabled={bulkEvaluating}
                              onClick={() => handleBulkRoundAction(Number(evaluatorRoundTab), 'Failed')}
                            >
                              <i className="bi bi-x-lg me-1"></i> Mark Not Cleared
                            </button>
                          </div>
                        )}
                      </div>

                      {evaluatorRoundTab !== 'matrix' ? (
                        <div>
                          <div className="alert alert-light border py-2 px-3 small mb-3 d-flex justify-content-between align-items-center">
                            <span>
                              <i className="bi bi-funnel-fill text-primary me-1"></i>
                              Showing <strong>{currentRoundList.length}</strong> candidate(s) eligible for{' '}
                              <strong>Round {evaluatorRoundTab}: {activeRoundObj?.roundName}</strong>.
                              {Number(evaluatorRoundTab) > 1 && ' Only candidates who cleared the previous round appear here.'}
                            </span>
                            <span className="text-muted">1-click tracking: Cleared / Failed / Absent</span>
                          </div>

                          <div className="table-responsive">
                            <table className="table table-hover align-middle mb-0 small">
                              <thead className="table-light text-muted small text-uppercase">
                                <tr>
                                  <th style={{ width: '36px' }}>
                                    <input
                                      type="checkbox"
                                      className="form-check-input"
                                      checked={isAllSelected}
                                      onChange={() => {
                                        setSelectedEvalStudentIds(isAllSelected ? [] : allVisibleIds);
                                      }}
                                    />
                                  </th>
                                  <th>Roll Number</th>
                                  <th>Student Name</th>
                                  <th>Dept</th>
                                  <th>Round {evaluatorRoundTab} Outcome</th>
                                  <th>Final Status</th>
                                  <th className="text-end">Quick Mark Result</th>
                                </tr>
                              </thead>
                              <tbody>
                                {currentRoundList.length === 0 ? (
                                  <tr>
                                    <td colSpan="7" className="text-center py-4 text-muted">
                                      {Number(evaluatorRoundTab) > 1
                                        ? `No candidates have cleared Round ${Number(evaluatorRoundTab) - 1} yet.`
                                        : 'No students have opted into this drive yet.'}
                                    </td>
                                  </tr>
                                ) : (
                                  currentRoundList.map((ev) => {
                                    const sid = String(ev.studentId || ev._id);
                                    const currentRoundItem = (ev.rounds || []).find((rnd) => rnd.roundNumber === Number(evaluatorRoundTab));
                                    const status = currentRoundItem ? currentRoundItem.status : 'Pending';
                                    const isChecked = selectedEvalStudentIds.includes(sid);

                                    return (
                                      <tr key={sid}>
                                        <td>
                                          <input
                                            type="checkbox"
                                            className="form-check-input"
                                            checked={isChecked}
                                            onChange={() =>
                                              setSelectedEvalStudentIds((prev) =>
                                                prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]
                                              )
                                            }
                                          />
                                        </td>
                                        <td className="fw-bold font-monospace text-primary">{ev.rollNumber}</td>
                                        <td className="fw-semibold">{ev.studentName}</td>
                                        <td>{ev.department}</td>
                                        <td>
                                          <span
                                            className={`badge px-2 py-1 ${
                                              status === 'Passed'
                                                ? 'bg-success'
                                                : status === 'Failed'
                                                ? 'bg-danger'
                                                : status === 'Absent'
                                                ? 'bg-warning text-dark'
                                                : 'bg-light text-dark border'
                                            }`}
                                          >
                                            {status === 'Passed' ? 'Cleared' : status === 'Failed' ? 'Not Cleared' : status}
                                          </span>
                                        </td>
                                        <td>
                                          <span className={`badge ${ev.finalStatus === 'Placed' ? 'bg-success' : 'bg-secondary'}`}>
                                            {ev.finalStatus}
                                          </span>
                                        </td>
                                        <td className="text-end">
                                          <div className="btn-group btn-group-sm">
                                            <button
                                              type="button"
                                              className={`btn ${status === 'Passed' ? 'btn-success' : 'btn-outline-success'}`}
                                              onClick={() => handleUpdateStudentRound(ev.studentId, Number(evaluatorRoundTab), 'Passed')}
                                              title="Cleared this round"
                                            >
                                              <i className="bi bi-check-lg me-1"></i> Cleared
                                            </button>
                                            <button
                                              type="button"
                                              className={`btn ${status === 'Failed' ? 'btn-danger' : 'btn-outline-danger'}`}
                                              onClick={() => handleUpdateStudentRound(ev.studentId, Number(evaluatorRoundTab), 'Failed')}
                                              title="Did not clear round"
                                            >
                                              <i className="bi bi-x-lg me-1"></i> Failed
                                            </button>
                                            <button
                                              type="button"
                                              className={`btn ${status === 'Absent' ? 'btn-warning' : 'btn-outline-secondary'}`}
                                              onClick={() => handleUpdateStudentRound(ev.studentId, Number(evaluatorRoundTab), 'Absent')}
                                              title="Mark Absent"
                                            >
                                              Absent
                                            </button>
                                            {(isFinalRoundTab || status === 'Passed') && ev.finalStatus !== 'Placed' && (
                                              <button
                                                type="button"
                                                className="btn btn-primary fw-semibold"
                                                onClick={() => handleUpdateStudentRound(ev.studentId, rounds.length, 'Placed', true, ev.placedRole, ev.placedCTC)}
                                              >
                                                <i className="bi bi-award me-1"></i> Mark Placed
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
                      ) : (
                        <div className="table-responsive">
                          <table className="table table-hover align-middle mb-0 small">
                            <thead className="table-light text-muted small text-uppercase">
                              <tr>
                                <th>Roll Number</th>
                                <th>Student Name</th>
                                <th>Dept</th>
                                {rounds.map((r) => (
                                  <th key={r.roundNumber}>R{r.roundNumber}: {r.roundName}</th>
                                ))}
                                <th>Final Status</th>
                                <th className="text-end">Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {allEvaluations.length === 0 ? (
                                <tr><td colSpan="8" className="text-center py-4 text-muted">No students have opted into this drive yet.</td></tr>
                              ) : (
                                allEvaluations.map((ev) => (
                                  <tr key={ev._id || ev.studentId}>
                                    <td className="fw-bold font-monospace text-primary">{ev.rollNumber}</td>
                                    <td className="fw-semibold">{ev.studentName}</td>
                                    <td>{ev.department}</td>
                                    {rounds.map((r) => {
                                      const currentRoundItem = (ev.rounds || []).find((rnd) => rnd.roundNumber === r.roundNumber);
                                      const status = currentRoundItem ? currentRoundItem.status : 'Pending';
                                      return (
                                        <td key={r.roundNumber}>
                                          <select
                                            className={`form-select form-select-sm fw-bold ${status === 'Passed' ? 'text-success' : status === 'Absent' ? 'text-danger' : 'text-secondary'}`}
                                            value={status}
                                            onChange={(e) => handleUpdateStudentRound(ev.studentId, r.roundNumber, e.target.value)}
                                          >
                                            <option value="Pending">Pending</option>
                                            <option value="Passed">Passed</option>
                                            <option value="Failed">Failed</option>
                                            <option value="Absent">Absent</option>
                                            <option value="-">-</option>
                                          </select>
                                        </td>
                                      );
                                    })}
                                    <td>
                                      <span className={`badge ${ev.finalStatus === 'Placed' ? 'bg-success' : 'bg-secondary'}`}>
                                        {ev.finalStatus}
                                      </span>
                                    </td>
                                    <td className="text-end">
                                      {ev.finalStatus !== 'Placed' ? (
                                        <button
                                          className="btn btn-sm btn-success py-0 px-2 fw-semibold"
                                          onClick={() => handleUpdateStudentRound(ev.studentId, rounds.length, 'Placed', true, ev.placedRole, ev.placedCTC)}
                                        >
                                          <i className="bi bi-check2-circle me-1"></i> Mark Placed
                                        </button>
                                      ) : (
                                        <span className="text-success small fw-bold">Placed ({ev.placedCTC})</span>
                                      )}
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="modal-footer bg-light" style={{ flexShrink: 0 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveDriveForEvaluations(null)}>
                  Close Evaluator
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* OFFER LETTER COLLECTION & VERIFICATION MODAL */}
      {showOfferLettersModal && (
        <OfferLetterVerificationModal
          onClose={() => setShowOfferLettersModal(false)}
          onStudentStatusUpdated={() => {
            loadAnalytics();
            loadOfferLetterCount();
          }}
        />
      )}

      {/* VOLUNTEERS ASSIGNMENT MODAL */}
      {volunteerDrive && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content border-0 shadow">
              <div className="modal-header bg-info text-dark">
                <div>
                  <h5 className="modal-title fw-bold mb-0">
                    <i className="bi bi-person-badge-fill me-2"></i> Placement Volunteers: {volunteerDrive.companyName}
                  </h5>
                  <small className="text-dark opacity-75">
                    Assigned student volunteers can track & update round-level results for this drive alone.
                  </small>
                </div>
                <button type="button" className="btn-close" onClick={() => setVolunteerDrive(null)}></button>
              </div>
              <div className="modal-body p-3">
                {/* Currently Assigned */}
                <div className="mb-3">
                  <div className="small fw-bold text-muted mb-2">
                    Assigned Volunteers ({(volunteerDrive.volunteers || []).length}):
                  </div>
                  {(volunteerDrive.volunteers || []).length === 0 ? (
                    <div className="text-muted small fst-italic">No volunteers assigned yet. Select students below.</div>
                  ) : (
                    <div className="d-flex flex-wrap gap-2">
                      {volunteerDrive.volunteers.map((v, i) => (
                        <span key={i} className="badge bg-info-subtle text-dark border border-info px-2 py-2 d-flex align-items-center gap-2">
                          <span>{v.name} ({v.rollNumber}) • {v.department}</span>
                          <button
                            type="button"
                            className="btn-close"
                            style={{ fontSize: '0.6rem' }}
                            onClick={() => handleToggleVolunteerForDrive(v)}
                          ></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Search Candidates */}
                <div className="input-group input-group-sm mb-2">
                  <span className="input-group-text bg-light"><i className="bi bi-search"></i></span>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Search student by Name, Roll Number, or Department..."
                    value={volunteerSearch}
                    onChange={(e) => handleSearchVolunteerCandidates(e.target.value)}
                  />
                </div>

                <div className="table-responsive border rounded" style={{ maxHeight: '280px', overflowY: 'auto' }}>
                  <table className="table table-sm table-hover align-middle mb-0 small">
                    <thead className="table-light sticky-top">
                      <tr>
                        <th>Roll No</th>
                        <th>Name</th>
                        <th>Department</th>
                        <th className="text-end">Assign</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loadingVolunteers ? (
                        <tr><td colSpan="4" className="text-center py-3 text-muted">Loading students...</td></tr>
                      ) : volunteerCandidates.length === 0 ? (
                        <tr><td colSpan="4" className="text-center py-3 text-muted">No matching students found.</td></tr>
                      ) : (
                        volunteerCandidates.map((cand) => {
                          const isSelected = (volunteerDrive.volunteers || []).some(
                            (v) => String(v.userId || v.studentId) === String(cand.userId || cand.id)
                          );
                          return (
                            <tr key={cand.id}>
                              <td className="fw-bold font-monospace text-primary">{cand.rollNumber}</td>
                              <td>{cand.name}</td>
                              <td>{cand.department} ({cand.section})</td>
                              <td className="text-end">
                                <button
                                  type="button"
                                  className={`btn btn-xs ${isSelected ? 'btn-danger' : 'btn-outline-info text-dark'}`}
                                  onClick={() => handleToggleVolunteerForDrive(cand)}
                                >
                                  {isSelected ? 'Remove' : '+ Add Volunteer'}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="modal-footer bg-light">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setVolunteerDrive(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm fw-semibold"
                  disabled={savingVolunteers}
                  onClick={handleSaveDriveVolunteers}
                >
                  {savingVolunteers ? 'Saving...' : 'Save Drive Volunteers'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK PLACEMENT EXCEL UPLOAD MODAL */}
      {showBulkPlacementModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1060 }}>
          <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
            <div className="modal-content border-0 shadow">
              <div className="modal-header bg-success text-white">
                <h5 className="modal-title fw-bold">
                  <i className="bi bi-file-earmark-excel-fill me-2"></i>Bulk Mark Placed via Excel
                </h5>
                <button
                  type="button"
                  className="btn-close btn-close-white"
                  onClick={() => {
                    setShowBulkPlacementModal(false);
                    setPlacementExcelFile(null);
                    setBulkPlacementResults(null);
                  }}
                ></button>
              </div>
              <div className="modal-body p-4">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 p-3 bg-light rounded border">
                  <div>
                    <h6 className="fw-bold mb-1">Match Existing Students & Update Placement Offers</h6>
                    <div className="text-muted small">
                      Matches students by <code>Roll No</code> or <code>College Email</code> and extracts single or multiple offers (Company, Location, Role, On/Off Campus, Offer Type, CTC/Stipend, Duration).
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-success text-nowrap"
                    onClick={handleDownloadBulkPlacementTemplate}
                  >
                    <i className="bi bi-download me-1"></i> Sample Template (.xlsx)
                  </button>
                </div>

                <form onSubmit={handleBulkPlacementUpload}>
                  <div className="mb-3">
                    <label className="form-label small fw-semibold">Select Placement Excel / CSV File (.xlsx, .xls, .csv)</label>
                    <input
                      type="file"
                      className="form-control"
                      accept=".xlsx, .xls, .csv"
                      onChange={(e) => {
                        setPlacementExcelFile(e.target.files[0] || null);
                        setBulkPlacementResults(null);
                      }}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-success w-100 py-2 fw-semibold" disabled={bulkPlacementUploading}>
                    {bulkPlacementUploading ? (
                      <span><span className="spinner-border spinner-border-sm me-2"></span>Matching Students & Updating Placements...</span>
                    ) : (
                      <span><i className="bi bi-cloud-arrow-up-fill me-2"></i>Upload & Update Placement Data</span>
                    )}
                  </button>
                </form>

                {bulkPlacementResults && (
                  <div className="mt-4 pt-3 border-top">
                    <h6 className="fw-bold text-dark mb-3">
                      <i className="bi bi-clipboard-check me-2 text-success"></i>Placement Import Summary
                    </h6>
                    <div className="row g-2 mb-3 text-center">
                      <div className="col-6 col-md-3">
                        <div className="p-2 rounded border bg-light">
                          <div className="small text-muted">Total Rows</div>
                          <div className="fs-5 fw-bold text-dark">{bulkPlacementResults.totalRows ?? 0}</div>
                        </div>
                      </div>
                      <div className="col-6 col-md-3">
                        <div className="p-2 rounded border bg-success-subtle">
                          <div className="small text-success fw-semibold">Marked Placed</div>
                          <div className="fs-5 fw-bold text-success">{bulkPlacementResults.placedCount ?? 0}</div>
                        </div>
                      </div>
                      <div className="col-6 col-md-3">
                        <div className="p-2 rounded border bg-secondary-subtle">
                          <div className="small text-secondary fw-semibold">Unplaced Skipped</div>
                          <div className="fs-5 fw-bold text-secondary">{bulkPlacementResults.unplacedSkippedCount ?? 0}</div>
                        </div>
                      </div>
                      <div className="col-6 col-md-3">
                        <div className="p-2 rounded border bg-danger-subtle">
                          <div className="small text-danger fw-semibold">Not Found / Errors</div>
                          <div className="fs-5 fw-bold text-danger">{bulkPlacementResults.failedCount ?? 0}</div>
                        </div>
                      </div>
                    </div>

                    {Array.isArray(bulkPlacementResults.errors) && bulkPlacementResults.errors.length > 0 && (
                      <div className="mb-3">
                        <h6 className="small fw-bold text-danger mb-2">
                          <i className="bi bi-exclamation-triangle-fill me-1"></i>
                          Unmatched / Failed Rows ({bulkPlacementResults.errors.length})
                        </h6>
                        <div className="table-responsive border rounded" style={{ maxHeight: '180px' }}>
                          <table className="table table-sm table-hover mb-0 small">
                            <thead className="table-light sticky-top">
                              <tr>
                                <th>Row</th>
                                <th>Roll No</th>
                                <th>Email</th>
                                <th>Reason</th>
                              </tr>
                            </thead>
                            <tbody>
                              {bulkPlacementResults.errors.map((err, idx) => (
                                <tr key={idx}>
                                  <td className="fw-bold">#{err.row}</td>
                                  <td className="font-monospace">{err.rollNumber || '—'}</td>
                                  <td>{err.email || '—'}</td>
                                  <td className="text-danger">{err.reason}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {Array.isArray(bulkPlacementResults.updatedStudents) && bulkPlacementResults.updatedStudents.length > 0 && (
                      <div>
                        <h6 className="small fw-bold text-success mb-2">
                          <i className="bi bi-award-fill me-1"></i>
                          Updated Placed Students ({bulkPlacementResults.updatedStudents.length})
                        </h6>
                        <div className="table-responsive border rounded" style={{ maxHeight: '200px' }}>
                          <table className="table table-sm table-striped mb-0 small">
                            <thead className="table-light sticky-top">
                              <tr>
                                <th>Roll No</th>
                                <th>Name</th>
                                <th>Offers Recorded</th>
                              </tr>
                            </thead>
                            <tbody>
                              {bulkPlacementResults.updatedStudents.map((st, idx) => (
                                <tr key={idx}>
                                  <td className="font-monospace fw-semibold">{st.rollNumber}</td>
                                  <td>{st.name}</td>
                                  <td>{st.offersSummary}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
