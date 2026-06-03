// ============================================
// Spacer — Spaced Repetition Study Tracker
// Core Application Logic (v2 — PWA + Notifications)
// ============================================

// ---- Constants ----
const STORAGE_KEY = 'spacer_topics';
const SETTINGS_KEY = 'spacer_settings';
const NOTIFIED_KEY = 'spacer_notified';
const REVIEW_INTERVALS = [0, 1, 4, 13]; // Day offsets: Day 1 (0), Day 2 (+1), Day 5 (+4), Day 14 (+13)
const MILESTONE_LABELS = ['Day 1 — Learn', 'Day 2 — 24hr Review', 'Day 5 — Active Recall', 'Day 14 — Mastery Test'];
const MILESTONE_ICONS = ['📖', '🔁', '🧠', '🏆'];
const CHECK_INTERVAL_MS = 60_000; // Check for due reviews every 60 seconds

// Subject configuration — Iraqi 6th Preparatory (strictly enforced)
const SUBJECT_CONFIG = {
  'Physics':       { label: 'Physics (الفيزياء)',                    emoji: '⚡', colorClass: 'physics',   accent: '#22d3ee' },
  'Chemistry':     { label: 'Chemistry (الكيمياء)',                  emoji: '🧪', colorClass: 'chemistry', accent: '#a78bfa' },
  'Biology':       { label: 'Biology (الأحياء)',                     emoji: '🧬', colorClass: 'biology',   accent: '#34d399' },
  'Arabic Qawaid': { label: "Arabic Qawa'id (قواعد اللغة العربية)", emoji: '✏️', colorClass: 'qawaid',   accent: '#60a5fa' },
  'Arabic Adab':   { label: 'Arabic Adab (الأدب والنصوص)',           emoji: '📜', colorClass: 'adab',      accent: '#fbbf24' },
};

// ---- Application State ----
let topics = [];
let activeFilter = 'all';
let confirmCallback = null;
let settings = {
  audioEnabled: false,
  notificationsAsked: false,
};
let swRegistration = null; // Service Worker registration reference

// ============================================
// DATE UTILITIES
// ============================================

/**
 * Creates a date-only string (YYYY-MM-DD) from a Date object.
 * Uses local timezone to avoid UTC offset issues.
 */
function toDateString(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Adds days to a date string, correctly handling month/year boundaries.
 * @param {string} dateStr - Date in YYYY-MM-DD format
 * @param {number} days - Number of days to add
 * @returns {string} New date in YYYY-MM-DD format
 */
function addDays(dateStr, days) {
  const parts = dateStr.split('-');
  const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  date.setDate(date.getDate() + days);
  return toDateString(date);
}

/**
 * Gets today's date as YYYY-MM-DD in local timezone.
 */
function getTodayString() {
  return toDateString(new Date());
}

/**
 * Formats a date string to a readable format: "Jun 3"
 */
function formatDateShort(dateStr) {
  const parts = dateStr.split('-');
  const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Formats a date string to a readable format: "June 3, 2026"
 */
function formatDateLong(dateStr) {
  const parts = dateStr.split('-');
  const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

/**
 * Checks if a date string matches today.
 */
function isToday(dateStr) {
  return dateStr === getTodayString();
}

/**
 * Checks if a date is in the past (before today).
 */
function isPast(dateStr) {
  return dateStr < getTodayString();
}

// ============================================
// LOCAL STORAGE
// ============================================

function saveTopics() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(topics));
  } catch (e) {
    console.error('Failed to save topics to localStorage:', e);
    showToast('Failed to save data. Storage might be full.', 'error');
  }
}

function loadTopics() {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    if (data) {
      topics = JSON.parse(data);
      // Migration: ensure all topics have required fields
      topics.forEach(t => {
        if (!t.id) t.id = generateId();
        if (!t.milestones) t.milestones = calculateMilestones(t.dateCompleted);
      });
    }
  } catch (e) {
    console.error('Failed to load topics from localStorage:', e);
    topics = [];
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}

function loadSettings() {
  try {
    const data = localStorage.getItem(SETTINGS_KEY);
    if (data) {
      const saved = JSON.parse(data);
      settings = { ...settings, ...saved };
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
}

/**
 * Tracks which topic+milestone combos have been notified today
 * to prevent notification spam.
 */
function getNotifiedSet() {
  try {
    const data = localStorage.getItem(NOTIFIED_KEY);
    if (data) {
      const parsed = JSON.parse(data);
      // Reset if it's a new day
      if (parsed.date !== getTodayString()) {
        return { date: getTodayString(), ids: [] };
      }
      return parsed;
    }
  } catch (e) { /* ignore */ }
  return { date: getTodayString(), ids: [] };
}

function markAsNotified(notifId) {
  const notified = getNotifiedSet();
  if (!notified.ids.includes(notifId)) {
    notified.ids.push(notifId);
  }
  try {
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(notified));
  } catch (e) { /* ignore */ }
}

// ============================================
// TOPIC MANAGEMENT
// ============================================

/**
 * Generates a unique ID for each topic.
 */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
}

/**
 * Calculates all 4 milestone dates from the completion date.
 * @param {string} dateCompleted - The Day 1 date (YYYY-MM-DD)
 * @returns {Array} Array of milestone objects
 */
function calculateMilestones(dateCompleted) {
  return REVIEW_INTERVALS.map((offset, index) => ({
    label: MILESTONE_LABELS[index],
    icon: MILESTONE_ICONS[index],
    targetDate: addDays(dateCompleted, offset),
    status: index === 0 ? 'completed' : 'pending', // Day 1 is auto-completed
  }));
}

/**
 * Creates a new topic entry.
 */
function createTopic(subject, topicName, dateCompleted) {
  const topic = {
    id: generateId(),
    subject,
    topicName,
    dateCompleted,
    milestones: calculateMilestones(dateCompleted),
    createdAt: new Date().toISOString(),
  };
  topics.unshift(topic);
  saveTopics();
  return topic;
}

/**
 * Determines the effective status of a milestone based on its state and target date.
 */
function getMilestoneStatus(milestone, index, milestones) {
  if (milestone.status === 'completed') return 'completed';

  // Check if the previous milestone is completed (unlock logic)
  if (index > 0 && milestones[index - 1].status !== 'completed') {
    return 'locked';
  }

  const today = getTodayString();
  if (milestone.targetDate === today) return 'pending';
  if (milestone.targetDate < today) return 'overdue';
  return 'pending'; // future date
}

/**
 * Calculates progress percentage (0-100) for a topic.
 * Day 1 logged = 10%, Day 2 done = 40%, Day 5 done = 70%, Day 14 done = 100%
 */
function getProgressPercent(topic) {
  let completed = 0;
  for (let i = 1; i < topic.milestones.length; i++) {
    if (topic.milestones[i].status === 'completed') completed++;
  }
  const progressMap = [10, 40, 70, 100];
  return progressMap[completed];
}

/**
 * Marks a milestone as completed.
 */
function completeMilestone(topicId, milestoneIndex) {
  const topic = topics.find(t => t.id === topicId);
  if (!topic) return;

  const milestone = topic.milestones[milestoneIndex];
  const status = getMilestoneStatus(milestone, milestoneIndex, topic.milestones);

  // Can only complete pending or overdue milestones
  if (status === 'locked' || status === 'completed') return;

  milestone.status = 'completed';
  saveTopics();
  renderAll();

  // Check if fully mastered
  if (milestoneIndex === 3) {
    showToast(`🏆 "${topic.topicName}" is now MASTERED!`, 'success');
    triggerConfetti();
  } else {
    showToast(`${milestone.icon} ${milestone.label} completed!`, 'success');
  }

  // Schedule notification for the next milestone if applicable
  scheduleNextNotification(topic);
}

/**
 * Resets a topic's curve back to Day 2 from today.
 */
function resetCurve(topicId) {
  const topic = topics.find(t => t.id === topicId);
  if (!topic) return;

  const today = getTodayString();
  topic.dateCompleted = today;
  topic.milestones = calculateMilestones(today);
  saveTopics();
  renderAll();
  showToast(`🔄 Curve reset for "${topic.topicName}". Starting fresh from today!`, 'info');
}

/**
 * Deletes a topic after confirmation.
 */
function deleteTopic(topicId) {
  const topic = topics.find(t => t.id === topicId);
  if (!topic) return;

  showConfirm(
    'Delete Topic?',
    `This will permanently remove "${topic.topicName}" and all its review data.`,
    () => {
      topics = topics.filter(t => t.id !== topicId);
      saveTopics();
      renderAll();
      showToast(`Deleted "${topic.topicName}"`, 'error');
    }
  );
}

// ============================================
// AUDIO SYSTEM (Web Audio API Synthesized Chime)
// ============================================

/**
 * Plays a clean, two-tone ascending chime using the Web Audio API.
 * No external audio file required — fully synthesized.
 */
function playChime() {
  if (!settings.audioEnabled) return;

  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();

    // --- Tone 1: D5 (587 Hz) ---
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, ctx.currentTime);
    gain1.gain.setValueAtTime(0.3, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc1.start(ctx.currentTime);
    osc1.stop(ctx.currentTime + 0.4);

    // --- Tone 2: A5 (880 Hz), slight delay for ascending effect ---
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
    gain2.gain.setValueAtTime(0, ctx.currentTime);
    gain2.gain.linearRampToValueAtTime(0.25, ctx.currentTime + 0.2);
    gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.65);
    osc2.start(ctx.currentTime + 0.15);
    osc2.stop(ctx.currentTime + 0.65);

    // --- Tone 3: E6 (1318 Hz), gentle top note ---
    const osc3 = ctx.createOscillator();
    const gain3 = ctx.createGain();
    osc3.connect(gain3);
    gain3.connect(ctx.destination);
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(1318.5, ctx.currentTime + 0.35);
    gain3.gain.setValueAtTime(0, ctx.currentTime);
    gain3.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 0.4);
    gain3.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.9);
    osc3.start(ctx.currentTime + 0.35);
    osc3.stop(ctx.currentTime + 0.9);

    // Close context after chime finishes
    setTimeout(() => ctx.close(), 1200);
  } catch (e) {
    console.warn('Audio chime failed:', e);
  }
}

/**
 * Toggles audio alerts on/off and updates the UI toggle.
 */
function toggleAudio() {
  settings.audioEnabled = !settings.audioEnabled;
  saveSettings();
  updateAudioToggleUI();

  if (settings.audioEnabled) {
    // Play a test chime so the user hears what it sounds like
    playChime();
    showToast('🔊 Audio alerts enabled', 'info');
  } else {
    showToast('🔇 Audio alerts disabled', 'info');
  }
}

/**
 * Updates the visual state of the audio toggle switch.
 */
function updateAudioToggleUI() {
  const track = document.getElementById('audio-toggle');
  if (!track) return;

  if (settings.audioEnabled) {
    track.classList.add('active');
  } else {
    track.classList.remove('active');
  }
}

// ============================================
// NOTIFICATION SYSTEM
// ============================================

/**
 * Returns the current notification permission state.
 */
function getNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission; // 'default', 'granted', or 'denied'
}

/**
 * Requests notification permission from the user.
 * Triggered by the "Enable Review Reminders" button.
 */
async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    showToast('Notifications are not supported in this browser.', 'error');
    updateNotificationButtonUI();
    return;
  }

  const current = Notification.permission;
  if (current === 'granted') {
    showToast('✅ Notifications are already enabled!', 'success');
    updateNotificationButtonUI();
    return;
  }

  if (current === 'denied') {
    showToast('⚠️ Notifications were blocked. Please enable them in your browser settings.', 'error');
    updateNotificationButtonUI();
    return;
  }

  // Request permission
  try {
    const result = await Notification.requestPermission();
    settings.notificationsAsked = true;
    saveSettings();

    if (result === 'granted') {
      showToast('🔔 Review reminders enabled! You\'ll be notified when reviews are due.', 'success');
      // Immediately check for any due reviews
      checkAndNotifyDueReviews();
    } else if (result === 'denied') {
      showToast('❌ Notification permission denied. You can change this in browser settings.', 'error');
    }
  } catch (e) {
    console.error('Notification permission error:', e);
    showToast('Failed to request notification permission.', 'error');
  }

  updateNotificationButtonUI();
}

/**
 * Updates the notification button's visual state.
 */
function updateNotificationButtonUI() {
  const btn = document.getElementById('notif-btn');
  const text = document.getElementById('notif-btn-text');
  if (!btn || !text) return;

  const permission = getNotificationPermission();

  // Remove all state classes
  btn.classList.remove('granted', 'denied');

  if (permission === 'granted') {
    btn.classList.add('granted');
    text.textContent = '✓ Reminders Active';
    btn.querySelector('svg').innerHTML = '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>';
  } else if (permission === 'denied') {
    btn.classList.add('denied');
    text.textContent = '✕ Reminders Blocked';
    btn.querySelector('svg').innerHTML = '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>';
  } else if (permission === 'unsupported') {
    btn.classList.add('denied');
    text.textContent = 'Notifications Unsupported';
    btn.disabled = true;
  } else {
    // 'default' — not yet asked
    text.textContent = 'Enable Review Reminders';
  }
}

/**
 * Sends a notification through the Service Worker (preferred)
 * or via the Notification API (fallback).
 */
function sendNotification(title, body, tag) {
  if (getNotificationPermission() !== 'granted') return;

  // Try Service Worker first (works better on mobile / in background)
  if (swRegistration) {
    try {
      swRegistration.active?.postMessage({
        type: 'SHOW_NOTIFICATION',
        title,
        body,
        tag: tag || 'spacer-review',
      });
      return;
    } catch (e) {
      console.warn('SW notification failed, falling back:', e);
    }
  }

  // Fallback to direct Notification API
  try {
    new Notification(title, {
      body,
      tag: tag || 'spacer-review',
      vibrate: [200, 100, 200],
      requireInteraction: false,
    });
  } catch (e) {
    console.warn('Direct notification failed:', e);
  }
}

/**
 * Calculates and schedules a notification for the next uncompleted milestone.
 */
function scheduleNextNotification(topic) {
  // Find the next pending/overdue milestone
  for (let i = 1; i < topic.milestones.length; i++) {
    const m = topic.milestones[i];
    if (m.status !== 'completed') {
      const status = getMilestoneStatus(m, i, topic.milestones);
      if (status !== 'locked') {
        // This is the next due milestone — check if it's today
        if (isToday(m.targetDate) || isPast(m.targetDate)) {
          const config = SUBJECT_CONFIG[topic.subject] || {};
          const label = config.label || topic.subject;
          const dayNum = i === 1 ? 2 : i === 2 ? 5 : 14;
          const notifId = `${topic.id}_m${i}`;

          const notified = getNotifiedSet();
          if (!notified.ids.includes(notifId)) {
            sendNotification(
              'Review Due Today! 📚',
              `${label} → ${topic.topicName} is ready for your Day ${dayNum} review. Tap to open tracker.`,
              notifId
            );
            markAsNotified(notifId);
          }
        }
      }
      break; // Only schedule the next one
    }
  }
}

/**
 * Periodically checks all topics for due reviews and sends notifications.
 * Called every CHECK_INTERVAL_MS when the app is open.
 */
function checkAndNotifyDueReviews() {
  if (getNotificationPermission() !== 'granted') return;

  const today = getTodayString();
  let dueCount = 0;

  topics.forEach(topic => {
    for (let i = 1; i < topic.milestones.length; i++) {
      const m = topic.milestones[i];
      if (m.status === 'completed') continue;

      const status = getMilestoneStatus(m, i, topic.milestones);
      if (status === 'locked') continue;

      if (m.targetDate === today || m.targetDate < today) {
        const config = SUBJECT_CONFIG[topic.subject] || {};
        const label = config.label || topic.subject;
        const dayNum = i === 1 ? 2 : i === 2 ? 5 : 14;
        const notifId = `${topic.id}_m${i}`;

        const notified = getNotifiedSet();
        if (!notified.ids.includes(notifId)) {
          sendNotification(
            'Review Due Today! 📚',
            `${label} → ${topic.topicName} is ready for your Day ${dayNum} review. Tap to open tracker.`,
            notifId
          );
          markAsNotified(notifId);
          dueCount++;
        }
      }
      break; // Only the first unlocked pending/overdue per topic
    }
  });

  return dueCount;
}

// ============================================
// RENDERING
// ============================================

/**
 * Main render function — re-renders all sections.
 */
function renderAll() {
  renderStats();
  renderAgenda();
  renderSubjectFilters();
  renderTopicList();
  updateNotificationButtonUI();
  updateAudioToggleUI();
}

/**
 * Renders the stats counters.
 */
function renderStats() {
  const today = getTodayString();
  let dueCount = 0;
  let completedReviews = 0;
  let masteredCount = 0;

  topics.forEach(topic => {
    topic.milestones.forEach((m, i) => {
      if (i === 0) return; // Skip Day 1
      if (m.status === 'completed') completedReviews++;
      const status = getMilestoneStatus(m, i, topic.milestones);
      if ((m.targetDate === today || status === 'overdue') && m.status !== 'completed') {
        // Only count if unlocked
        if (i === 0 || topic.milestones[i - 1].status === 'completed') {
          dueCount++;
        }
      }
    });
    // Check mastered (all milestones completed)
    if (topic.milestones.every(m => m.status === 'completed')) {
      masteredCount++;
    }
  });

  animateCounter('stat-due', dueCount);
  animateCounter('stat-total', topics.length);
  animateCounter('stat-completed', completedReviews);
  animateCounter('stat-mastered', masteredCount);
}

/**
 * Simple counter animation.
 */
function animateCounter(elementId, target) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const current = parseInt(el.textContent) || 0;
  if (current === target) return;

  const duration = 400;
  const steps = 20;
  const increment = (target - current) / steps;
  let step = 0;

  const timer = setInterval(() => {
    step++;
    el.textContent = Math.round(current + increment * step);
    if (step >= steps) {
      el.textContent = target;
      clearInterval(timer);
    }
  }, duration / steps);
}

/**
 * Renders today's agenda section.
 * Plays audio chime if due items exist (on initial load).
 */
function renderAgenda() {
  const container = document.getElementById('agenda-list');
  if (!container) return;
  const today = getTodayString();
  const todayDateEl = document.getElementById('today-date');
  if (todayDateEl) todayDateEl.textContent = formatDateLong(today);

  // Collect all due reviews for today (including overdue)
  const agendaItems = [];
  topics.forEach(topic => {
    topic.milestones.forEach((m, i) => {
      if (i === 0) return; // Skip Day 1
      if (m.status === 'completed') return;
      const status = getMilestoneStatus(m, i, topic.milestones);
      if (status === 'locked') return;

      if (m.targetDate === today || (m.targetDate < today && m.status !== 'completed')) {
        agendaItems.push({
          topic,
          milestone: m,
          milestoneIndex: i,
          isOverdue: m.targetDate < today,
        });
      }
    });
  });

  if (agendaItems.length === 0) {
    container.innerHTML = `
      <div class="glass-card p-8 text-center">
        <div class="text-4xl mb-3">✨</div>
        <p class="text-slate-300 font-medium">All caught up!</p>
        <p class="text-slate-500 text-sm mt-1">No reviews due today. Great job staying on track!</p>
      </div>
    `;
    return;
  }

  container.innerHTML = agendaItems.map(item => {
    const config = SUBJECT_CONFIG[item.topic.subject] || { emoji: '📚', colorClass: 'default', label: item.topic.subject };
    const dayClass = item.milestoneIndex === 1 ? 'day2' : item.milestoneIndex === 2 ? 'day5' : 'day14';
    const overdueTag = item.isOverdue
      ? `<span class="inline-flex items-center gap-1 text-xs font-semibold text-rose-400 bg-rose-400/10 px-2 py-1 rounded-lg">⚠️ OVERDUE</span>`
      : '';

    return `
      <div class="glass-card agenda-card ${dayClass} p-5">
        <div class="flex items-center justify-between gap-4">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap mb-1">
              <span class="badge badge-${config.colorClass}">${config.emoji} ${escapeHtml(config.label || item.topic.subject)}</span>
              ${overdueTag}
            </div>
            <h3 class="text-white font-semibold text-base truncate">${escapeHtml(item.topic.topicName)}</h3>
            <p class="text-slate-400 text-sm mt-0.5">${item.milestone.icon} ${item.milestone.label}</p>
          </div>
          <button
            class="check-btn ${item.isOverdue ? 'overdue' : 'pending'}"
            onclick="completeMilestone('${item.topic.id}', ${item.milestoneIndex})"
            aria-label="Mark ${item.milestone.label} as complete"
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          </button>
        </div>
      </div>
    `;
  }).join('');
}

/**
 * Renders the subject filter pills.
 */
function renderSubjectFilters() {
  const container = document.getElementById('subject-filters');
  if (!container) return;
  const subjects = [...new Set(topics.map(t => t.subject))];

  let html = `<button class="filter-pill ${activeFilter === 'all' ? 'active' : ''}" data-subject="all">All (${topics.length})</button>`;

  subjects.forEach(subject => {
    const config = SUBJECT_CONFIG[subject] || { emoji: '📚', colorClass: 'default', label: subject };
    const count = topics.filter(t => t.subject === subject).length;
    html += `<button class="filter-pill ${activeFilter === subject ? 'active' : ''}" data-subject="${escapeAttr(subject)}">${config.emoji} ${escapeHtml(config.label || subject)} (${count})</button>`;
  });

  container.innerHTML = html;

  // Event delegation for filter pills (avoids inline onclick with special characters)
  container.querySelectorAll('.filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      filterSubject(btn.dataset.subject);
    });
  });
}

/**
 * Sets the active subject filter and re-renders.
 */
function filterSubject(subject) {
  activeFilter = subject;
  renderSubjectFilters();
  renderTopicList();
}

/**
 * Renders the master topic list.
 */
function renderTopicList() {
  const container = document.getElementById('topic-list');
  if (!container) return;
  let filtered = activeFilter === 'all' ? topics : topics.filter(t => t.subject === activeFilter);

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="mx-auto">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
        </svg>
        <p class="text-lg font-medium">No topics yet</p>
        <p class="text-sm mt-2">Add your first study topic to start tracking your spaced repetition schedule.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map((topic, idx) => {
    const config = SUBJECT_CONFIG[topic.subject] || { emoji: '📚', colorClass: 'default', accent: '#fb7185', label: topic.subject };
    const progress = getProgressPercent(topic);
    const isMastered = topic.milestones.every(m => m.status === 'completed');

    // Build milestone steps
    const milestonesHtml = topic.milestones.map((m, i) => {
      const status = getMilestoneStatus(m, i, topic.milestones);
      const isLast = i === topic.milestones.length - 1;

      let statusIcon = '';
      let statusClass = '';
      let dateColor = 'text-slate-500';

      if (status === 'completed') {
        statusIcon = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
        statusClass = 'completed';
        dateColor = 'text-emerald-400';
      } else if (status === 'overdue') {
        statusIcon = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
        statusClass = 'overdue';
        dateColor = 'text-rose-400';
      } else if (status === 'locked') {
        statusIcon = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
        statusClass = 'locked';
        dateColor = 'text-slate-600';
      } else {
        statusIcon = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/></svg>`;
        statusClass = 'pending';
        dateColor = 'text-slate-400';
      }

      const clickHandler = (status !== 'locked' && status !== 'completed' && i > 0)
        ? `onclick="completeMilestone('${topic.id}', ${i})"`
        : '';

      return `
        <div class="milestone-step">
          <button class="check-btn ${statusClass}" ${clickHandler} aria-label="${m.label} - ${status}">
            ${statusIcon}
          </button>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-medium ${status === 'locked' ? 'text-slate-600' : 'text-slate-200'}">${m.icon} ${m.label}</p>
            <p class="text-xs ${dateColor}">${formatDateShort(m.targetDate)}${status === 'overdue' ? ' — Overdue!' : isToday(m.targetDate) && status !== 'completed' ? ' — Today!' : ''}</p>
          </div>
        </div>
        ${!isLast ? `<div class="milestone-connector ${status === 'completed' ? 'completed' : ''}"></div>` : ''}
      `;
    }).join('');

    return `
      <div class="glass-card topic-row" style="animation-delay: ${idx * 0.05}s">
        <!-- Topic Header -->
        <div class="p-5 pb-3">
          <div class="flex items-start justify-between gap-3">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap mb-1.5">
                <span class="badge badge-${config.colorClass}">${config.emoji} ${escapeHtml(config.label || topic.subject)}</span>
                ${isMastered ? '<span class="badge" style="background: rgba(251, 191, 36, 0.15); color: #fbbf24; border: 1px solid rgba(251, 191, 36, 0.25);">🏆 Mastered</span>' : ''}
              </div>
              <h3 class="text-white font-semibold text-base">${escapeHtml(topic.topicName)}</h3>
              <p class="text-slate-500 text-xs mt-1">Started ${formatDateShort(topic.dateCompleted)}</p>
            </div>
            <div class="flex gap-2 flex-shrink-0">
              <button class="btn-reset" onclick="resetCurve('${topic.id}')" title="Reset curve">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="23 4 23 10 17 10"/>
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
                </svg>
                Reset
              </button>
              <button class="btn-danger" onclick="deleteTopic('${topic.id}')" title="Delete topic">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                </svg>
              </button>
            </div>
          </div>

          <!-- Progress Bar -->
          <div class="mt-4 mb-1">
            <div class="flex items-center justify-between mb-2">
              <span class="text-xs font-medium text-slate-400">Retention Progress</span>
              <span class="text-xs font-bold" style="color: ${config.accent}">${progress}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill progress-${config.colorClass}" style="width: ${progress}%"></div>
            </div>
          </div>
        </div>

        <!-- Milestones -->
        <div class="px-5 pb-5 pt-2">
          ${milestonesHtml}
        </div>
      </div>
    `;
  }).join('');
}

// ============================================
// MODAL MANAGEMENT
// ============================================

function openAddModal() {
  document.getElementById('add-modal').style.display = 'flex';
  document.getElementById('input-date').value = getTodayString();
  updateDatePreview();
  document.body.style.overflow = 'hidden';
  // Focus the subject select after animation
  setTimeout(() => document.getElementById('input-subject').focus(), 300);
}

function closeAddModal() {
  document.getElementById('add-modal').style.display = 'none';
  document.getElementById('add-topic-form').reset();
  document.getElementById('date-preview').style.display = 'none';
  document.body.style.overflow = '';
}

function handleModalOverlayClick(event) {
  if (event.target === event.currentTarget) {
    closeAddModal();
  }
}

function showConfirm(title, message, callback) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  document.getElementById('confirm-modal').style.display = 'flex';
  confirmCallback = callback;

  const actionBtn = document.getElementById('confirm-action-btn');
  // Clone to remove old event listeners
  const newBtn = actionBtn.cloneNode(true);
  actionBtn.parentNode.replaceChild(newBtn, actionBtn);
  newBtn.addEventListener('click', () => {
    if (confirmCallback) confirmCallback();
    closeConfirmModal();
  });
}

function closeConfirmModal() {
  document.getElementById('confirm-modal').style.display = 'none';
  confirmCallback = null;
}

// ============================================
// FORM HANDLING
// ============================================

function handleAddTopic(event) {
  event.preventDefault();

  const subject = document.getElementById('input-subject').value;
  const topicName = document.getElementById('input-topic').value.trim();
  const dateCompleted = document.getElementById('input-date').value;

  if (!subject || !topicName || !dateCompleted) {
    showToast('Please fill in all fields.', 'error');
    return;
  }

  // Check for duplicate
  const exists = topics.some(t =>
    t.subject === subject &&
    t.topicName.toLowerCase() === topicName.toLowerCase()
  );
  if (exists) {
    showToast('This topic already exists in the same subject!', 'error');
    return;
  }

  const topic = createTopic(subject, topicName, dateCompleted);
  closeAddModal();
  renderAll();
  showToast(`📖 "${topicName}" added to your schedule!`, 'success');

  // Schedule notification for the first review
  scheduleNextNotification(topic);
}

/**
 * Updates the date preview when the completion date changes.
 */
function updateDatePreview() {
  const dateInput = document.getElementById('input-date').value;
  if (!dateInput) {
    document.getElementById('date-preview').style.display = 'none';
    return;
  }

  document.getElementById('date-preview').style.display = 'block';
  document.getElementById('preview-day2').textContent = formatDateShort(addDays(dateInput, 1));
  document.getElementById('preview-day5').textContent = formatDateShort(addDays(dateInput, 4));
  document.getElementById('preview-day14').textContent = formatDateShort(addDays(dateInput, 13));
}

// ============================================
// TOAST NOTIFICATIONS
// ============================================

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = message;
  container.appendChild(toast);

  // Auto-remove after 3 seconds
  setTimeout(() => {
    toast.classList.add('toast-exit');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ============================================
// CONFETTI EFFECT
// ============================================

function triggerConfetti() {
  const colors = ['#34d399', '#22d3ee', '#a78bfa', '#fbbf24', '#fb7185', '#60a5fa', '#6366f1'];
  for (let i = 0; i < 40; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + 'vw';
    piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDuration = (Math.random() * 1.5 + 1) + 's';
    piece.style.animationDelay = Math.random() * 0.5 + 's';
    piece.style.width = (Math.random() * 8 + 6) + 'px';
    piece.style.height = (Math.random() * 8 + 6) + 'px';
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 3000);
  }
}

// ============================================
// UTILITY
// ============================================

/**
 * Escapes HTML special characters to prevent XSS.
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/**
 * Escapes a string for use in HTML attributes (data-* etc.)
 */
function escapeAttr(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ============================================
// KEYBOARD SHORTCUTS
// ============================================

document.addEventListener('keydown', (e) => {
  // Escape closes modals
  if (e.key === 'Escape') {
    closeAddModal();
    closeConfirmModal();
  }
  // Ctrl/Cmd + N opens add modal
  if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
    e.preventDefault();
    openAddModal();
  }
});

// ============================================
// SERVICE WORKER REGISTRATION
// ============================================

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    console.warn('Service Workers not supported in this browser.');
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    swRegistration = registration;
    console.log('✅ Service Worker registered:', registration.scope);

    // Handle updates
    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing;
      newWorker.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          // New version available
          showToast('🔄 New version available! Refresh to update.', 'info');
        }
      });
    });
  } catch (e) {
    console.error('Service Worker registration failed:', e);
  }
}

// ============================================
// INITIALIZATION
// ============================================

document.addEventListener('DOMContentLoaded', () => {
  // Load saved data
  loadSettings();
  loadTopics();

  // Register service worker
  registerServiceWorker();

  // Set up date input listener
  const dateInput = document.getElementById('input-date');
  if (dateInput) {
    dateInput.addEventListener('change', updateDatePreview);
    dateInput.addEventListener('input', updateDatePreview);
  }

  // Initial render
  renderAll();

  // Set today's date display
  const todayDateEl = document.getElementById('today-date');
  if (todayDateEl) todayDateEl.textContent = formatDateLong(getTodayString());

  // Check for due reviews on load & play chime if items waiting
  setTimeout(() => {
    const dueCount = getDueCount();
    if (dueCount > 0 && settings.audioEnabled) {
      playChime();
    }
    // Send notifications for due items
    checkAndNotifyDueReviews();
  }, 1000); // Small delay to let SW register first

  // Periodic due-review check (every 60 seconds while app is open)
  setInterval(() => {
    checkAndNotifyDueReviews();
    // Re-render agenda in case date changed (e.g., midnight rollover)
    renderAll();
  }, CHECK_INTERVAL_MS);

  console.log('🚀 Spacer v2 initialized — PWA + Notifications ready!');
});

/**
 * Returns count of currently due/overdue items.
 */
function getDueCount() {
  const today = getTodayString();
  let count = 0;
  topics.forEach(topic => {
    topic.milestones.forEach((m, i) => {
      if (i === 0) return;
      if (m.status === 'completed') return;
      const status = getMilestoneStatus(m, i, topic.milestones);
      if (status === 'locked') return;
      if (m.targetDate === today || m.targetDate < today) {
        count++;
      }
    });
  });
  return count;
}
