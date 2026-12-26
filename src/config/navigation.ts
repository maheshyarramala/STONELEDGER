import {
  LayoutDashboard,
  Building2,
  Users,
  Factory,
  Package,
  ShoppingCart,
  ClipboardList,
  FileText,
  Truck,
  PackageCheck,
  Route,
  IndianRupee,
  Receipt,
  BookOpen,
  BookMarked,
  BarChart3,
  FolderOpen,
  HardDriveDownload,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import type { TableName } from '@/src/db/types';

export type ModuleId =
  | 'dashboard'
  | 'business-profile'
  | 'customers'
  | 'suppliers'
  | 'products'
  | 'purchase-orders'
  | 'sales-orders'
  | 'invoices'
  | 'transport'
  | 'dispatches'
  | 'eway-bill'
  | 'payments'
  | 'expenses'
  | 'customer-ledger'
  | 'supplier-ledger'
  | 'reports'
  | 'documents'
  | 'backup'
  | 'settings';

export type NavGroupId = 'overview' | 'masters' | 'trade' | 'logistics' | 'finance' | 'system';

export interface NavModuleItem {
  id: ModuleId;
  label: string;
  shortTitle: string;
  group: NavGroupId;
  groupLabel: string;
  icon: LucideIcon;
  bundle: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  status: 'ready' | 'planned';
  summary: string;
  tables: TableName[];
  plannedCapabilities: string[];
}

export const NAV_GROUPS: Array<{ id: NavGroupId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'masters', label: 'Masters' },
  { id: 'trade', label: 'Trade & Billing' },
  { id: 'logistics', label: 'Logistics & Compliance' },
  { id: 'finance', label: 'Finance & Books' },
  { id: 'system', label: 'System & Records' },
];

export const NAV_MODULES: NavModuleItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortTitle: 'Dashboard',
    group: 'overview',
    groupLabel: 'Overview',
    icon: LayoutDashboard,
    bundle: 1,
    status: 'ready',
    summary: 'Daily sales, purchases, tonnage supplied, trips, outstanding balances, and EWB readiness.',
    tables: ['salesInvoices', 'purchaseOrders', 'trips', 'dispatches', 'ewayBills', 'payments', 'expenses'],
    plannedCapabilities: [
      'Real-time KPI totals computed from local IndexedDB records',
      '19-module implementation roadmap and quick navigation',
      'Bundle 1 local database health snapshot',
    ],
  },
  {
    id: 'business-profile',
    label: 'Business Profile',
    shortTitle: 'Business Profile',
    group: 'masters',
    groupLabel: 'Masters',
    icon: Building2,
    bundle: 2,
    status: 'ready',
    summary: 'Store legal name, trade name, GSTIN, PAN, bank account, logo, signatory, and document numbering once.',
    tables: ['businessProfiles'],
    plannedCapabilities: [
      'Single-entry company details reused across every new invoice and document',
      'Historical business detail snapshots preserved inside finalized documents',
      'Logo upload and authorized signatory configuration for A4 templates',
    ],
  },
  {
    id: 'customers',
    label: 'Customers',
    shortTitle: 'Customers',
    group: 'masters',
    groupLabel: 'Masters',
    icon: Users,
    bundle: 2,
    status: 'ready',
    summary: 'Manage poultry farms and buyers with billing details, GSTIN, payment terms, and multiple farm sites.',
    tables: ['customers'],
    plannedCapabilities: [
      'Full customer master with GSTIN validation and opening balance',
      'Multiple delivery locations per poultry farm or buyer',
      'Searchable selector reused in orders, invoices, dispatches, and E-Way Bills',
    ],
  },
  {
    id: 'suppliers',
    label: 'Suppliers / Factories',
    shortTitle: 'Suppliers',
    group: 'masters',
    groupLabel: 'Masters',
    icon: Factory,
    bundle: 2,
    status: 'ready',
    summary: 'Maintain limestone factories, quarry plants, multiple loading points, bank details, and opening balances.',
    tables: ['suppliers'],
    plannedCapabilities: [
      'Factory and supplier directory with multiple loading locations',
      'Optional supplier bank details for payment tracking',
      'Seamless reuse in purchase orders, trips, and E-Way Bill Part A',
    ],
  },
  {
    id: 'products',
    label: 'Products & HSN',
    shortTitle: 'Products & HSN',
    group: 'masters',
    groupLabel: 'Masters',
    icon: Package,
    bundle: 2,
    status: 'ready',
    summary: 'Configure limestone varieties, units (MT/KG), user-verified HSN codes, applicable GST rates, and base rates.',
    tables: ['products'],
    plannedCapabilities: [
      'Configurable HSN codes and GST rates (never pre-invented or hardcoded)',
      'Default Metric Tonnes (MT) with support for KG and alternative units',
      'Separate default purchase and selling rates with active/inactive toggle',
    ],
  },
  {
    id: 'purchase-orders',
    label: 'Purchase Orders',
    shortTitle: 'Purchase Orders',
    group: 'trade',
    groupLabel: 'Trade & Billing',
    icon: ShoppingCart,
    bundle: 3,
    status: 'ready',
    summary: 'Record factory purchase orders, quantities, rates, discounts, taxes, and remaining unreceived tonnage.',
    tables: ['purchaseOrders', 'purchaseInvoices'],
    plannedCapabilities: [
      'Multi-item purchase order entry with automatic taxable value calculation',
      'Configurable transaction model (resale, commission/agency, bill-to/ship-to)',
      'Live tracking of received vs remaining quantity across multiple trips',
    ],
  },
  {
    id: 'sales-orders',
    label: 'Sales Orders',
    shortTitle: 'Sales Orders',
    group: 'trade',
    groupLabel: 'Trade & Billing',
    icon: ClipboardList,
    bundle: 3,
    status: 'ready',
    summary: 'Record poultry farm sales orders with separate billing and ship-to destinations and partial dispatch tracking.',
    tables: ['salesOrders'],
    plannedCapabilities: [
      'Separate bill-to and ship-to destination selection per order',
      'Automatic remaining quantity tracking for split lorry deliveries',
      'Payment terms and commission/agency income support',
    ],
  },
  {
    id: 'invoices',
    label: 'Invoices',
    shortTitle: 'Invoices',
    group: 'trade',
    groupLabel: 'Trade & Billing',
    icon: FileText,
    bundle: 4,
    status: 'ready',
    summary: 'Centralized GST calculation engine for Tax Invoices, Proforma Invoices, Credit Notes, and Debit Notes.',
    tables: ['salesInvoices', 'purchaseInvoices', 'documentSequences'],
    plannedCapabilities: [
      'Automatic CGST/SGST vs IGST split based on place of supply',
      'Financial-year-based consecutive numbering with immutable finalized snapshots',
      'Professional A4 PDF generation, preview, download, and cancellation audit trail',
    ],
  },
  {
    id: 'transport',
    label: 'Lorry & Transport',
    shortTitle: 'Lorry & Transport',
    group: 'logistics',
    groupLabel: 'Logistics & Compliance',
    icon: Truck,
    bundle: 5,
    status: 'ready',
    summary: 'Manage transporters, vehicles, drivers, trip sheets, loading weights, freight, and weighbridge slips.',
    tables: ['transporters', 'vehicles', 'drivers', 'trips', 'weighments'],
    plannedCapabilities: [
      'Reusable vehicle, driver, and transporter masters with GSTIN / Transporter ID',
      'Trip sheets linking orders, empty/gross/net weights, freight, and trip costs',
      'Manual weighbridge entry with weighment slip attachment storage',
    ],
  },
  {
    id: 'dispatches',
    label: 'Dispatch & Deliveries',
    shortTitle: 'Dispatches',
    group: 'logistics',
    groupLabel: 'Logistics & Compliance',
    icon: PackageCheck,
    bundle: 5,
    status: 'ready',
    summary: 'Handle multiple trips per order, delivery challans, short deliveries, rejected quantities, and confirmations.',
    tables: ['dispatches'],
    plannedCapabilities: [
      'Link multiple trips and delivery challans against a single order or invoice',
      'Track vehicle changes, short delivery, rejected weight, and net received MT',
      'Delivery confirmation recording and printable A4 delivery challans',
    ],
  },
  {
    id: 'eway-bill',
    label: 'E-Way Bill Centre',
    shortTitle: 'E-Way Bill Centre',
    group: 'logistics',
    groupLabel: 'Logistics & Compliance',
    icon: Route,
    bundle: 5,
    status: 'ready',
    summary: 'Complete offline EWB workspace for Part A/B preparation, validation, official-schema JSON export, and response import.',
    tables: ['ewayBills', 'ewayBillEvents'],
    plannedCapabilities: [
      'Create, edit, duplicate, and validate unlimited local EWB drafts offline',
      'Single and bulk official-schema JSON export with schema versioning',
      'Track local vs government-generated status and import portal response files',
    ],
  },
  {
    id: 'payments',
    label: 'Payments & Receipts',
    shortTitle: 'Payments & Receipts',
    group: 'finance',
    groupLabel: 'Finance & Books',
    icon: IndianRupee,
    bundle: 6,
    status: 'ready',
    summary: 'Record cash, bank, UPI, and cheque transactions with partial invoice allocation and printable receipts.',
    tables: ['payments', 'receipts'],
    plannedCapabilities: [
      'Customer receipts, supplier payments, and transporter payouts',
      'Partial invoice allocation with real-time outstanding balance calculation',
      'Printable A4 payment receipts saved with business snapshot',
    ],
  },
  {
    id: 'expenses',
    label: 'Expenses',
    shortTitle: 'Expenses',
    group: 'finance',
    groupLabel: 'Finance & Books',
    icon: Receipt,
    bundle: 6,
    status: 'ready',
    summary: 'Track freight, loading, unloading, weighbridge, labour, diesel, and miscellaneous costs linked to orders or trips.',
    tables: ['expenses'],
    plannedCapabilities: [
      'Seven dedicated limestone supply expense categories',
      'Link each expense to a trip, purchase order, sales order, or invoice',
      'Monthly and annual expense summaries for accurate margin calculations',
    ],
  },
  {
    id: 'customer-ledger',
    label: 'Customer Ledger',
    shortTitle: 'Customer Ledger',
    group: 'finance',
    groupLabel: 'Finance & Books',
    icon: BookOpen,
    bundle: 6,
    status: 'ready',
    summary: 'Party-wise customer statement showing opening balance, invoices, receipts, credit notes, and running balance.',
    tables: ['customers', 'salesInvoices', 'payments'],
    plannedCapabilities: [
      'Running debit/credit balance per customer with date-range filtering',
      'Overdue invoice aging visibility',
      'Exportable A4 Customer Statement PDF and CSV',
    ],
  },
  {
    id: 'supplier-ledger',
    label: 'Supplier Ledger',
    shortTitle: 'Supplier Ledger',
    group: 'finance',
    groupLabel: 'Finance & Books',
    icon: BookMarked,
    bundle: 6,
    status: 'ready',
    summary: 'Factory-wise statement tracking opening balances, purchase bills, payments, and net payable balance.',
    tables: ['suppliers', 'purchaseInvoices', 'payments'],
    plannedCapabilities: [
      'Running payable ledger per limestone factory',
      'Cross-link to purchase orders and trips',
      'Exportable A4 Supplier Statement PDF and CSV',
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    shortTitle: 'Reports',
    group: 'finance',
    groupLabel: 'Finance & Books',
    icon: BarChart3,
    bundle: 6,
    status: 'ready',
    summary: 'Sales, purchase, GST summary, tonnage, trip, expense, collection, outstanding, and transparent P&L reports.',
    tables: ['salesInvoices', 'purchaseInvoices', 'trips', 'expenses', 'payments'],
    plannedCapabilities: [
      'GST input/output kept strictly separate from profit and margin calculations',
      'Reseller vs commission margin formulas with transparent breakdown',
      'Interactive charts plus CSV and PDF exports',
    ],
  },
  {
    id: 'documents',
    label: 'Document Centre',
    shortTitle: 'Document Centre',
    group: 'system',
    groupLabel: 'System & Records',
    icon: FolderOpen,
    bundle: 4,
    status: 'ready',
    summary: 'Central library for all 15 A4 PDF templates with print preview, download, and historical records.',
    tables: ['salesInvoices', 'purchaseInvoices', 'dispatches', 'trips', 'receipts', 'weighments'],
    plannedCapabilities: [
      'Tax Invoice, Proforma, PO, SO, Delivery Challan, Credit/Debit Notes',
      'Payment Receipt, Lorry Hire Voucher, Trip Sheet, Weighment & GRN',
      'Customer and Supplier statements with instant browser print support',
    ],
  },
  {
    id: 'backup',
    label: 'Backup & Restore',
    shortTitle: 'Backup & Restore',
    group: 'system',
    groupLabel: 'System & Records',
    icon: HardDriveDownload,
    bundle: 7,
    status: 'ready',
    summary: 'Export AES-256-GCM encrypted .stledger backups using Web Crypto API, verify integrity, and restore safely.',
    tables: ['auditLogs', 'settings'],
    plannedCapabilities: [
      'Client-side password-encrypted backup using Web Crypto API (zero cloud upload)',
      'Pre-restore schema validation, automatic safety backup, and atomic Full Replace Restore',
      'Offline PWA service worker, storage health checks, and backup reminders',
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    shortTitle: 'Settings',
    group: 'system',
    groupLabel: 'System & Records',
    icon: Settings,
    bundle: 1,
    status: 'ready',
    summary: 'Configure active financial year, units, numbering formats, backup reminders, and inspect local IndexedDB health.',
    tables: ['settings', 'documentSequences', 'auditLogs'],
    plannedCapabilities: [
      'Live financial year, default unit, and transaction model configuration',
      'Document numbering format customization across all 12 document series',
      'IndexedDB integrity checker and append-only audit log viewer',
    ],
  },
];

export function getModuleById(id: ModuleId): NavModuleItem {
  return NAV_MODULES.find((item) => item.id === id) ?? NAV_MODULES[0];
}
