// ─────────────────────────────────────────────
// Default config used when a client has none set
// ─────────────────────────────────────────────

export const LAND_CONFIG = {
  type: 'land',
  terminology: { contact: 'Contact', contacts: 'Contacts' },
  leadSourceOptions: ['Launch Control', 'Snipe'],
  contactMethodOptions: [],
  // One-click call-outcome notes (Notes tab). Each appends a note verbatim.
  quickNotes: ['Left voicemail', 'Called — no answer', 'NFS', 'Wrong number', 'Not interested', 'Call back later'],
  statuses: [
    { value: 'New Lead',           color: '#6b7280' },
    { value: 'Contacted',          color: '#3b82f6' },
    { value: 'Hot Lead',           color: '#f97316' },
    { value: 'Offer Made',         color: '#f59e0b' },
    { value: 'Offer Rejected/NFS', color: '#a855f7' },
    { value: 'UC',                 color: '#10b981' },
    { value: 'Closed',             color: '#059669' },
    { value: 'Dead/Pass',          color: '#ef4444' },
    // Not a pipeline stage — a buyer, i.e. someone to sell lots to. Sits last so
    // the seller pipeline above it still reads top-to-bottom.
    { value: 'Buyer',              color: '#06b6d4' },
  ],
  statsPills: [
    { label: 'total',          status: null,         color: 'var(--text)' },
    { label: 'offers',         status: 'Offer Made', color: '#fbbf24' },
    { label: 'under contract', status: 'UC',         color: '#34d399' },
    { label: 'closed',         status: 'Closed',     color: '#10b981' },
  ],
  // Follow-up queue. Three cooperating rules, in precedence order:
  //   excludeStatuses — never due, whatever else says. A dead lead is not a call.
  //   cadence         — logging a note (= a call) schedules the next attempt into
  //                     follow_up_on. attemptDays are cumulative days from attempt 1, so
  //                     [0,3,7,14,30,60] means day 0, 3, 7, 14, 30, 60, then repeatEvery
  //                     forever. See src/lib/followUpCadence.js.
  //   days/statuses   — the backstop for contacts with no scheduled date at all: in
  //                     `statuses` with no note in `days` days. `statusDays` overrides the
  //                     window per status. See contactFilters.isFollowUpDue/followUpWindow.
  followUp: {
    days: 90, statuses: ['Contacted', 'Hot Lead'], statusDays: { 'Hot Lead': 7 },
    excludeStatuses: ['Dead/Pass', 'Closed', 'Offer Rejected/NFS'],
    cadence: {
      attemptDays: [0, 3, 7, 14, 30, 60],
      repeatEvery: 60,
      statuses: ['New Lead', 'Contacted', 'Hot Lead'],
      minAttempts: 7,
    },
  },
  tabs: ['notes', 'offers'],
  visibleFields: ['county', 'taxMapIds', 'acreage', 'ownerAddress', 'propertyAddresses'],
  listColumns: ['name', 'phone', 'county', 'status'],
};

export const RESTAURANT_CONFIG = {
  type: 'restaurant',
  terminology: { contact: 'Customer', contacts: 'Customers' },
  leadSourceOptions: [],
  contactMethodOptions: [],
  quickNotes: [],
  statuses: [
    { value: 'New',      color: '#6b7280' },
    { value: 'Regular',  color: '#3b82f6' },
    { value: 'VIP',      color: '#f59e0b' },
    { value: 'Inactive', color: '#ef4444' },
  ],
  statsPills: [
    { label: 'total',    status: null,      color: 'var(--text)' },
    { label: 'regular',  status: 'Regular', color: '#60a5fa' },
    { label: 'vip',      status: 'VIP',     color: '#fbbf24' },
    { label: 'inactive', status: 'Inactive',color: '#f87171' },
  ],
  // No auto-due statuses and no call cadence for this vertical — manual dates still work.
  followUp: { days: 90, statuses: [], excludeStatuses: ['Inactive'] },
  tabs: ['notes'],
  visibleFields: [],
  listColumns: ['name', 'phone', 'status'],
};

export const GENERIC_CONFIG = {
  type: 'generic',
  terminology: { contact: 'Contact', contacts: 'Contacts' },
  leadSourceOptions: [],
  contactMethodOptions: [],
  quickNotes: ['Left voicemail', 'Called — no answer', 'Not interested', 'Call back later'],
  statuses: [
    { value: 'New Lead',   color: '#6b7280' },
    { value: 'Contacted',  color: '#3b82f6' },
    { value: 'Interested', color: '#f59e0b' },
    { value: 'Converted',  color: '#10b981' },
    { value: 'Dead',       color: '#ef4444' },
  ],
  statsPills: [
    { label: 'total',     status: null,        color: 'var(--text)' },
    { label: 'interested',status: 'Interested', color: '#fbbf24' },
    { label: 'converted', status: 'Converted',  color: '#34d399' },
  ],
  followUp: {
    days: 90, statuses: ['Contacted'],
    excludeStatuses: ['Dead', 'Converted'],
    cadence: {
      attemptDays: [0, 3, 7, 14, 30, 60],
      repeatEvery: 60,
      statuses: ['New Lead', 'Contacted', 'Interested'],
      minAttempts: 7,
    },
  },
  tabs: ['notes'],
  visibleFields: [],
  listColumns: ['name', 'phone', 'status'],
};

// A bank's shared relationship book. `companies: true` turns on the second kind of
// contact (a business) and the links between businesses and people — see lib/links.js.
// Status describes the relationship with the bank; on a company, "Loan Customer" is the
// answer to "who actually has the loan", since the borrower is usually the LLC.
export const BANKING_CONFIG = {
  type: 'banking',
  companies: true,
  // Connections & Ways In: the contact page's third column (PLAN.md). Banking only for now.
  connections: true,
  // "Where to Be": upcoming events on the Dashboard, written weekly by a Claude routine
  // (db/20261203_where_to_be.sql) through the workspace's feed token.
  events: true,
  terminology: { contact: 'Contact', contacts: 'Contacts' },
  leadSourceOptions: [],
  contactMethodOptions: [],
  quickNotes: ['Left voicemail', 'Called — no answer', 'Met in person', 'Sent info', 'Call back later'],
  statuses: [
    { value: 'Target',           color: '#ec4899' }, // was gray, which read as "nothing here" on the map
    { value: 'Prospect',         color: '#3b82f6' },
    { value: 'Loan Customer',    color: '#10b981' },
    { value: 'Deposit Customer', color: '#06b6d4' },
    // Not a pipeline stage: a pure networking relationship (referral source, peer) that
    // nobody is selling to but that has to be kept warm. See followUp below.
    { value: 'In Network',       color: '#f59e0b' },
    { value: 'Former Customer',  color: '#a855f7' },
    { value: 'Not a Fit',        color: '#ef4444' },
  ],
  statsPills: [
    { label: 'total',             status: null,               color: 'var(--text)' },
    { label: 'prospects',         status: 'Prospect',         color: '#60a5fa' },
    { label: 'loan customers',    status: 'Loan Customer',    color: '#34d399' },
    { label: 'deposit customers', status: 'Deposit Customer', color: '#22d3ee' },
  ],
  // In Network is in `statuses` but not in `cadence.statuses` on purpose: it resurfaces
  // after 90 days without a note (a keep-in-touch rhythm) instead of being chased on the
  // 3/7/14-day sales cadence. Target IS on the cadence but at a flat 90 days per call
  // (fixedGaps): a cold target gets a quarterly touch however many calls it has had;
  // only once it becomes a Prospect does the 3/7/14 ramp apply.
  followUp: {
    days: 90, statuses: ['Prospect', 'In Network'],
    excludeStatuses: ['Not a Fit', 'Former Customer'],
    cadence: {
      attemptDays: [0, 3, 7, 14, 30, 60],
      repeatEvery: 60,
      statuses: ['Target', 'Prospect'],
      fixedGaps: { Target: 90 },
      minAttempts: 7,
    },
  },
  tabs: ['notes'],
  visibleFields: [],
  listColumns: ['name', 'status'],
};

export const PRESET_TYPES = [
  { value: 'land',       label: 'Land Acquisition' },
  { value: 'restaurant', label: 'Restaurant / Hospitality' },
  { value: 'generic',    label: 'General Marketing' },
  { value: 'banking',    label: 'Banking Relationships' },
];

const PRESETS = { land: LAND_CONFIG, restaurant: RESTAURANT_CONFIG, generic: GENERIC_CONFIG, banking: BANKING_CONFIG };

// Merge saved client config with defaults so missing keys always fall back cleanly
export function resolveConfig(client) {
  if (!client) return LAND_CONFIG;
  const base = PRESETS[client.config?.type] || LAND_CONFIG;
  if (!client.config) return base;
  return {
    ...base,
    ...client.config,
    statuses:    client.config.statuses    || base.statuses,
    statsPills:  client.config.statsPills  || base.statsPills,
    tabs:        client.config.tabs        || base.tabs,
    visibleFields: client.config.visibleFields ?? base.visibleFields,
    listColumns: client.config.listColumns || base.listColumns,
    terminology: { ...base.terminology, ...(client.config.terminology || {}) },
    leadSourceOptions:    client.config.leadSourceOptions    ?? base.leadSourceOptions,
    contactMethodOptions: client.config.contactMethodOptions ?? base.contactMethodOptions,
    quickNotes:           client.config.quickNotes           ?? base.quickNotes,
    // Shallow-merged, not replaced: followUp now carries `cadence` and `excludeStatuses`
    // alongside `days`/`statuses`, and a client overriding just one key would otherwise
    // drop the rest. (No client overrides it today — this is the guard for when one does.)
    followUp:             { ...base.followUp, ...(client.config.followUp || {}) },
  };
}

// For bar/badge color lookup by status value
export function getStatusColor(config, statusValue) {
  const s = config.statuses.find(s => s.value === statusValue);
  return s?.color || '#6b7280';
}

// Offer status palette. Plain hex (not CSS vars) because callers build
// alpha-tinted backgrounds via string concat (`${c}18`). Light theme needs
// darker shades for contrast on white surfaces.
const OFFER_STATUS_COLORS = {
  dark:  { Pending: '#fbbf24', Accepted: '#10b981', Rejected: '#f87171', Countered: '#60a5fa' },
  light: { Pending: '#b45309', Accepted: '#047857', Rejected: '#dc2626', Countered: '#2563eb' },
};

export function getOfferStatusColors(theme) {
  return OFFER_STATUS_COLORS[theme === 'light' ? 'light' : 'dark'];
}