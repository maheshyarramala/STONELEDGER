export type TransactionModel = 'purchase_resale' | 'commission_agency' | 'bill_to_ship_to';

export type OrderStatus =
  | 'draft'
  | 'confirmed'
  | 'partially_fulfilled'
  | 'fulfilled'
  | 'cancelled';

export type InvoiceStatus =
  | 'draft'
  | 'issued'
  | 'converted'
  | 'finalized'
  | 'partially_paid'
  | 'paid'
  | 'cancelled';

export type PaymentStatus = 'unpaid' | 'partial' | 'paid';

export type PaymentMode = 'cash' | 'bank_transfer' | 'upi' | 'cheque' | 'other';

export type TripStatus =
  | 'draft'
  | 'planned'
  | 'assigned'
  | 'at_loading_point'
  | 'loading'
  | 'loaded'
  | 'in_transit'
  | 'at_delivery_point'
  | 'partially_delivered'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export type DispatchStatus =
  | 'planned'
  | 'prepared'
  | 'loading_confirmed'
  | 'dispatched'
  | 'in_transit'
  | 'partially_delivered'
  | 'delivered'
  | 'short_delivered'
  | 'rejected'
  | 'cancelled';

export type EwbStatus =
  | 'local_draft'
  | 'locally_validated'
  | 'validation_failed'
  | 'ready_for_export'
  | 'exported'
  | 'awaiting_portal_submission'
  | 'submitted'
  | 'government_ewb_generated'
  | 'part_b_pending'
  | 'active'
  | 'updated'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export type ExpenseCategory =
  | 'lorry_freight'
  | 'loading'
  | 'unloading'
  | 'weighbridge_charges'
  | 'fuel'
  | 'driver_expenses'
  | 'labour'
  | 'office_expenses'
  | 'rent'
  | 'electricity'
  | 'telephone_internet'
  | 'repairs_maintenance'
  | 'bank_charges'
  | 'professional_fees'
  | 'diesel_reimbursement'
  | 'miscellaneous'
  | (string & {});

export type DocumentSequenceType =
  | 'sales_invoice'
  | 'purchase_invoice'
  | 'proforma_invoice'
  | 'sales_order'
  | 'purchase_order'
  | 'delivery_challan'
  | 'credit_note'
  | 'debit_note'
  | 'payment_receipt'
  | 'lorry_hire_voucher'
  | 'trip_sheet'
  | 'ewb_draft'
  | 'supplier_payment_voucher'
  | 'transporter_payment_voucher'
  | 'expense_voucher'
  | 'advance_voucher'
  | 'financial_adjustment';

export interface BaseRecord {
  id?: number;
  uid: string;
  createdAt: string;
  updatedAt: string;
}

export interface AddressBlock {
  label?: string;
  line1: string;
  line2?: string;
  city: string;
  district?: string;
  state: string;
  stateCode: string;
  pinCode: string;
}

export interface BankDetails {
  bankName: string;
  accountNumber: string;
  ifsc: string;
  branch: string;
  accountHolderName?: string;
}

export interface DocumentFormatConfig {
  prefix: string;
  padding: number;
  includeFY: boolean;
  separator: string;
}

export type GstRegistrationType = 'regular' | 'composition' | 'unregistered';

export interface BusinessProfile extends BaseRecord {
  legalName: string;
  tradeName: string;
  gstRegistrationType?: GstRegistrationType;
  gstin: string;
  pan: string;
  address: AddressBlock;
  mobile: string;
  email: string;
  bankDetails: BankDetails;
  logoDataUrl?: string;
  authorizedSignatory: string;
  signatureDataUrl?: string;
  activeFinancialYear: string;
  defaultGstNote?: string;
  defaultInvoiceTerms?: string;
  defaultPlaceOfSupplyRule?: 'customer_billing' | 'delivery_location';
  version?: number;
  invoiceNumberingFormat: DocumentFormatConfig;
  documentFormats: Partial<Record<DocumentSequenceType, DocumentFormatConfig>>;
  isActive: boolean;
}

export interface CustomerLocation extends AddressBlock {
  id: string;
  contactPerson?: string;
  mobile?: string;
  isDefault?: boolean;
}

export interface Customer extends BaseRecord {
  legalName: string;
  tradeName: string;
  gstin: string;
  contactPerson: string;
  mobile: string;
  email: string;
  billingAddress: AddressBlock;
  deliveryAddresses: CustomerLocation[];
  paymentTermsDays: number;
  openingBalance: number;
  openingBalanceType: 'dr' | 'cr';
  notes: string;
  isActive: boolean;
}

export interface SupplierLocation extends AddressBlock {
  id: string;
  contactPerson?: string;
  phone?: string;
  isDefault?: boolean;
}

export interface Supplier extends BaseRecord {
  factoryName: string;
  legalName: string;
  gstin: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: AddressBlock;
  locations: SupplierLocation[];
  bankDetails?: BankDetails;
  paymentTermsDays: number;
  openingBalance: number;
  openingBalanceType: 'dr' | 'cr';
  notes: string;
  isActive: boolean;
}

export interface Product extends BaseRecord {
  name: string;
  limestoneVariety: string;
  description: string;
  hsnCode: string; // User-configured only; never fabricated
  unit: string; // Default: "MT"
  customUnitLabel?: string;
  gstRatePercent: number | null; // User-configured & validated against authoritative references
  gstRateVerified?: boolean;
  gstReferenceNote?: string;
  purchaseRate: number;
  sellingRate: number;
  isActive: boolean;
}

export interface OrderCommissionConfig {
  mode: 'per_mt' | 'percent' | 'fixed';
  rate: number;
  principalName?: string;
  agentNotes?: string;
  calculatedCommission: number;
}

export interface OrderLineItem {
  id: string;
  productUid: string;
  productName: string;
  description: string;
  hsnCode: string;
  unit: string;
  customUnitLabel?: string;
  unitConversionFactorToMT?: number | null; // Explicit factor for BAG/LOAD/CUSTOM; null otherwise
  quantity: number;
  dispatchedQuantity: number;
  cancelledQuantity?: number;
  shortQuantity?: number;
  rate: number;
  masterRateSnapshot?: number;
  discountPercent: number;
  discountAmount: number;
  orderDiscountShare?: number;
  taxableValue: number;
  gstRatePercent: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
}

export interface PurchaseOrder extends BaseRecord {
  orderNumber: string;
  financialYear: string;
  orderDate: string;
  expectedLoadingDate?: string;
  transactionModel: TransactionModel;
  supplierUid: string;
  supplierLocationId?: string;
  supplierNameSnapshot: string;
  supplierGstinSnapshot?: string;
  supplierAddressSnapshot?: AddressBlock;
  loadingLocationSnapshot?: AddressBlock;
  billToPartyUid?: string;
  shipToPartyUid?: string;
  businessSnapshot?: BusinessSnapshot;
  placeOfSupplyStateCode?: string;
  isInterState?: boolean;
  items: OrderLineItem[];
  totalQuantity: number;
  receivedQuantity: number;
  shortQuantity?: number;
  cancelledQuantity?: number;
  remainingQuantity: number;
  subtotal: number;
  discountTotal: number;
  orderDiscountPercent?: number;
  orderDiscountAmount?: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  roundOff: number;
  totalAmount: number;
  estimatedAllocatedExpenses?: number;
  paymentTermsDays?: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  notes: string;
  linkedSalesOrderUid?: string;
  cancellationReason?: string;
  cancelledAt?: string;
}

export interface SalesOrder extends BaseRecord {
  orderNumber: string;
  financialYear: string;
  orderDate: string;
  expectedDeliveryDate?: string;
  transactionModel: TransactionModel;
  customerUid: string;
  billingPartyUid: string; // Can differ from ship-to in bill_to_ship_to / agency deals
  billingPartyNameSnapshot?: string;
  billingAddressSnapshot?: AddressBlock;
  shipToPartyUid?: string;
  shipToNameSnapshot?: string;
  deliveryLocationId?: string;
  deliveryAddressSnapshot?: AddressBlock;
  supplierUid?: string; // Optional principal / factory reference for commission or bill-to/ship-to
  supplierNameSnapshot?: string;
  customerNameSnapshot: string;
  customerGstinSnapshot?: string;
  businessSnapshot?: BusinessSnapshot;
  placeOfSupplyStateCode?: string;
  isInterState?: boolean;
  items: OrderLineItem[];
  totalQuantity: number;
  dispatchedQuantity: number;
  shortQuantity?: number;
  cancelledQuantity?: number;
  remainingQuantity: number;
  subtotal: number;
  discountTotal: number;
  orderDiscountPercent?: number;
  orderDiscountAmount?: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  roundOff: number;
  totalAmount: number;
  commissionAmount?: number;
  commissionConfig?: OrderCommissionConfig;
  linkedPurchaseOrderUid?: string;
  estimatedPurchaseCost?: number;
  estimatedAllocatedExpenses?: number;
  estimatedMargin?: number;
  paymentTermsDays: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  notes: string;
  specialInstructions?: string;
  cancellationReason?: string;
  cancelledAt?: string;
}

export interface OrderFulfillmentLineAllocation {
  lineItemId: string;
  productUid: string;
  productName: string;
  unit: string;
  quantity: number;
  shortQuantity: number;
  cancelledQuantity: number;
}

export interface OrderFulfillment extends BaseRecord {
  orderType: 'purchase' | 'sales';
  orderUid: string;
  orderNumber: string;
  idempotencyKey: string; // Prevents duplicate submission of the same receipt/delivery
  eventType: 'receipt' | 'delivery';
  eventDate: string;
  referenceNumber: string;
  vehicleNumber: string;
  transporterName?: string;
  driverName?: string;
  totalQuantity: number;
  shortQuantity: number;
  cancelledQuantity: number;
  unit: string;
  normalizedMT: number | null;
  overrideAuthorized: boolean;
  overrideReason?: string;
  lineAllocations: OrderFulfillmentLineAllocation[];
  notes: string;
}

export interface BusinessSnapshot {
  legalName: string;
  tradeName: string;
  gstin: string;
  pan: string;
  address: AddressBlock;
  mobile: string;
  email: string;
  bankDetails: BankDetails;
  logoDataUrl?: string;
  authorizedSignatory: string;
}

export interface PartySnapshot {
  uid: string;
  legalName: string;
  tradeName?: string;
  gstin: string;
  address: AddressBlock;
  mobile?: string;
  email?: string;
}

export interface InvoiceLineItem {
  id: string;
  productUid: string;
  productName: string;
  description: string;
  hsnCode: string;
  unit: string;
  customUnitLabel?: string;
  sourceOrderLineId?: string;
  sourceProformaLineId?: string;
  quantity: number;
  rate: number;
  grossAmount?: number;
  discountPercent?: number;
  discountAmount: number;
  orderDiscountShare?: number;
  taxableValue: number;
  gstRatePercent: number;
  gstRateConfigured?: boolean;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  igstRate: number;
  igstAmount: number;
  lineTotal: number;
}

export interface PurchaseMismatchItem {
  field: 'quantity' | 'rate' | 'hsn' | 'gst_rate' | 'tax_amount' | 'taxable_value' | 'total_amount';
  lineItemId?: string;
  productName?: string;
  poValue: string | number;
  invoiceValue: string | number;
  difference?: number;
  message: string;
}

export interface PurchaseInvoice extends BaseRecord {
  invoiceNumber: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate?: string;
  financialYear: string;
  invoiceDate: string;
  dueDate?: string;
  paymentTermsDays?: number;
  transactionModel: TransactionModel;
  purchaseOrderUid?: string;
  purchaseOrderNumber?: string;
  entrySource?: 'from_po' | 'manual';
  supplierUid: string;
  supplierSnapshot: PartySnapshot;
  businessSnapshot?: BusinessSnapshot;
  placeOfSupplyStateCode: string;
  placeOfSupplyStateName?: string;
  supplyType?: 'intra_state' | 'inter_state';
  isInterState: boolean;
  items: InvoiceLineItem[];
  subtotal?: number;
  lineDiscountTotal?: number;
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
  discountTotal?: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal?: number;
  roundOffEnabled?: boolean;
  roundOff: number;
  totalAmount: number;
  paidAmount: number;
  balanceDue: number;
  mismatches?: PurchaseMismatchItem[];
  hasMismatch?: boolean;
  mismatchAcknowledged?: boolean;
  mismatchNote?: string;
  validationWarnings?: string[];
  isImmutable?: boolean;
  status: InvoiceStatus;
  notes: string;
  finalizedAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
}

export interface SalesInvoice extends BaseRecord {
  invoiceNumber: string;
  financialYear: string;
  invoiceDate: string;
  documentKind: 'tax_invoice' | 'proforma_invoice' | 'credit_note' | 'debit_note';
  originalInvoiceUid?: string;
  originalInvoiceNumber?: string;
  sourceProformaUid?: string;
  sourceProformaNumber?: string;
  convertedToInvoiceUid?: string;
  convertedToInvoiceNumber?: string;
  convertedAt?: string;
  transactionModel: TransactionModel;
  salesOrderUid?: string;
  salesOrderNumber?: string;
  supplierUid?: string;
  supplierNameSnapshot?: string;
  dispatchUids: string[];
  businessSnapshot: BusinessSnapshot;
  businessSnapshotId?: string;
  customerUid: string;
  billToSnapshot: PartySnapshot;
  shipToSnapshot: PartySnapshot;
  placeOfSupplyStateCode: string;
  placeOfSupplyStateName?: string;
  supplyType?: 'intra_state' | 'inter_state';
  isInterState: boolean;
  reverseCharge: boolean;
  vehicleNumber?: string;
  transporterName?: string;
  items: InvoiceLineItem[];
  subtotal?: number;
  lineDiscountTotal?: number;
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
  discountTotal?: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal?: number;
  roundOffEnabled?: boolean;
  roundOff: number;
  totalAmount: number;
  amountInWords?: string;
  receivedAmount: number;
  balanceDue: number;
  dueDate?: string;
  paymentTermsDays?: number;
  termsAndConditions?: string;
  declaration?: string;
  adjustmentReason?: string;
  adjustmentType?: 'partial' | 'full';
  validationWarnings?: string[];
  isImmutable?: boolean;
  status: InvoiceStatus;
  notes: string;
  finalizedAt?: string;
  cancelledAt?: string;
  cancellationReason?: string;
}

export interface DocumentSnapshotRecord {
  id?: number;
  uid: string;
  documentType: 'tax_invoice' | 'proforma_invoice' | 'purchase_invoice' | 'credit_note' | 'debit_note';
  documentUid: string;
  documentNumber: string;
  financialYear: string;
  snapshotVersion: number;
  businessSnapshot?: BusinessSnapshot;
  partySnapshot: PartySnapshot;
  shipToSnapshot?: PartySnapshot;
  documentPayloadJson: string;
  sealedAt: string;
}

export interface DocumentSequenceHistoryEntry {
  id?: number;
  uid: string;
  sequenceKey: string;
  documentType: DocumentSequenceType;
  financialYear: string;
  sequenceValue: number;
  documentNumber: string;
  entityUid?: string;
  event: 'allocated' | 'finalized' | 'cancelled' | 'format_updated';
  note?: string;
  timestamp: string;
}

export type DocumentRelationType =
  | 'order_to_invoice'
  | 'order_to_proforma'
  | 'proforma_to_invoice'
  | 'po_to_purchase_invoice'
  | 'invoice_to_credit_note'
  | 'invoice_to_debit_note'
  | 'order_to_trip'
  | 'order_to_dispatch'
  | 'order_to_challan'
  | 'dispatch_to_challan'
  | 'trip_to_dispatch'
  | 'trip_to_challan'
  | 'trip_to_lorry_hire'
  | 'trip_to_weighment'
  | 'invoice_to_ewb'
  | 'challan_to_ewb'
  | 'dispatch_to_ewb';

export interface DocumentRelation {
  id?: number;
  uid: string;
  sourceType: string;
  sourceUid: string;
  sourceNumber: string;
  targetType: string;
  targetUid: string;
  targetNumber: string;
  relationType: DocumentRelationType;
  createdAt: string;
}

export interface Transporter extends BaseRecord {
  name: string;
  gstin: string;
  transporterId: string;
  contactPerson: string;
  phone: string;
  email?: string;
  address: string;
  city?: string;
  state?: string;
  stateCode?: string;
  pinCode?: string;
  bankDetails?: BankDetails;
  notes: string;
  isActive: boolean;
}

export interface Vehicle extends BaseRecord {
  registrationNumber: string;
  vehicleType: string;
  vehicleCategory?: string;
  capacityMT: number;
  ownerName: string;
  ownerPhone: string;
  transporterUid?: string;
  transporterNameSnapshot?: string;
  insuranceExpiry?: string;
  fitnessExpiry?: string;
  permitExpiry?: string;
  pucExpiry?: string;
  notes?: string;
  isActive: boolean;
}

export interface Driver extends BaseRecord {
  name: string;
  mobile: string;
  drivingLicenceRef: string;
  licenceExpiry?: string;
  transporterUid?: string;
  transporterNameSnapshot?: string;
  notes: string;
  isActive: boolean;
}

export type FreightCalculationMethod =
  | 'per_trip'
  | 'per_tonne'
  | 'per_km'
  | 'fixed'
  | 'custom';

export interface LorryHireRecord extends BaseRecord {
  voucherNumber: string;
  financialYear: string;
  hireDate: string;
  tripUid?: string;
  tripNumber?: string;
  transporterUid?: string;
  transporterNameSnapshot: string;
  vehicleUid?: string;
  vehicleNumberSnapshot: string;
  driverUid?: string;
  driverNameSnapshot: string;
  driverMobileSnapshot?: string;
  originLocation: string;
  destinationLocation: string;
  quantity: number;
  unit: string;
  distanceKm?: number;
  freightMethod: FreightCalculationMethod;
  freightRate: number;
  agreedFreight: number;
  loadingCharges: number;
  unloadingCharges: number;
  waitingCharges: number;
  otherExpenses: number;
  totalPayableBeforeTax: number;
  /** Freight GST is NEVER auto-calculated unless explicitly enabled with a verified rate. */
  freightGstApplicable: boolean;
  freightGstTreatment?: 'none' | 'rcm' | 'forward_charge';
  freightGstRatePercent?: number | null;
  freightGstAmount: number;
  grandTotalPayable: number;
  advancePaid: number;
  balancePayable: number;
  paymentStatus: PaymentStatus;
  linkedPurchaseOrderUid?: string;
  linkedSalesOrderUid?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  notes: string;
  status: 'draft' | 'confirmed' | 'cancelled';
  cancellationReason?: string;
}

export interface Trip extends BaseRecord {
  tripNumber: string;
  financialYear: string;
  loadingDate: string;
  plannedLoadingDate?: string;
  actualLoadingDate?: string;
  plannedDeliveryDate?: string;
  actualDeliveryDate?: string;
  transactionModel: TransactionModel;
  purchaseOrderUid?: string;
  purchaseOrderNumber?: string;
  salesOrderUid?: string;
  salesOrderNumber?: string;
  billToPartyUid?: string;
  billToNameSnapshot?: string;
  shipToPartyUid?: string;
  shipToNameSnapshot?: string;
  loadingLocation?: string;
  deliveryLocation?: string;
  vehicleUid: string;
  vehicleNumberSnapshot: string;
  driverUid?: string;
  driverNameSnapshot?: string;
  driverMobileSnapshot?: string;
  transporterUid?: string;
  transporterNameSnapshot?: string;
  supplierUid?: string;
  supplierNameSnapshot?: string;
  customerUid?: string;
  customerNameSnapshot?: string;
  unit?: string;
  expectedQuantity?: number;
  loadedQuantity?: number;
  deliveredQuantity?: number;
  shortQuantity?: number;
  excessQuantity?: number;
  loadingWeightMT: number;
  emptyWeightMT: number;
  grossWeightMT: number;
  netWeightMT: number;
  estimatedFreight?: number;
  freightAmount: number;
  loadingExpenses: number;
  unloadingExpenses: number;
  waitingCharges?: number;
  otherExpenses: number;
  totalTripExpenses: number;
  officialLoadingWeighmentUid?: string;
  officialDeliveryWeighmentUid?: string;
  lorryHireUid?: string;
  idempotencyKey?: string;
  overrideAuthorized?: boolean;
  overrideReason?: string;
  orderFulfillmentSynced?: boolean;
  status: TripStatus;
  statusHistory?: Array<{
    fromStatus: TripStatus | 'created';
    toStatus: TripStatus;
    timestamp: string;
    note?: string;
  }>;
  notes: string;
  cancellationReason?: string;
}

export interface DeliveryChallanLineItem {
  id: string;
  productUid: string;
  productName: string;
  description?: string;
  hsnCode?: string;
  unit: string;
  customUnitLabel?: string;
  sourceOrderLineId?: string;
  quantity: number;
  remarks?: string;
}

export interface DeliveryChallan extends BaseRecord {
  challanNumber: string;
  financialYear: string;
  challanDate: string;
  reasonForMovement: string;
  salesOrderUid?: string;
  salesOrderNumber?: string;
  dispatchUid?: string;
  tripUid?: string;
  tripNumber?: string;
  salesInvoiceUid?: string;
  salesInvoiceNumber?: string;
  ewayBillUid?: string;
  ewayBillRef?: string;
  businessSnapshot?: BusinessSnapshot;
  customerUid?: string;
  consignorName: string;
  consignorGstin?: string;
  consignorAddress: AddressBlock;
  consigneeName: string;
  consigneeGstin?: string;
  deliveryAddress: AddressBlock;
  transporterUid?: string;
  transporterName: string;
  vehicleNumber: string;
  driverName?: string;
  driverMobile?: string;
  items: DeliveryChallanLineItem[];
  totalQuantity: number;
  unit: string;
  customerAcknowledgedBy?: string;
  acknowledgedDate?: string;
  deliveryDate?: string;
  remarks: string;
  status: 'draft' | 'issued' | 'delivered' | 'cancelled';
  isImmutable?: boolean;
  cancellationReason?: string;
}

export interface Dispatch extends BaseRecord {
  challanNumber: string;
  financialYear: string;
  dispatchDate: string;
  dispatchTime?: string;
  salesOrderUid?: string;
  salesOrderNumber?: string;
  purchaseOrderUid?: string;
  purchaseOrderNumber?: string;
  salesInvoiceUid?: string;
  salesInvoiceNumber?: string;
  deliveryChallanUid?: string;
  deliveryChallanNumber?: string;
  tripUid?: string;
  tripNumber?: string;
  ewayBillUid?: string;
  ewayBillLocalRef?: string;
  transporterUid?: string;
  transporterName?: string;
  vehicleNumber: string;
  driverUid?: string;
  driverName?: string;
  driverMobile?: string;
  loadingLocation?: string;
  deliveryLocation?: string;
  unit?: string;
  dispatchedQuantityMT: number;
  receivedQuantityMT: number;
  shortQuantityMT: number;
  rejectedQuantityMT: number;
  returnedQuantityMT?: number;
  deliveryDate?: string;
  deliveryConfirmedBy?: string;
  deliveryRemarks?: string;
  invoiceRequirementWarning?: string;
  status: DispatchStatus;
  idempotencyKey?: string;
  overrideAuthorized?: boolean;
  overrideReason?: string;
  orderFulfillmentSynced?: boolean;
  attachmentName?: string;
  attachmentDataUrl?: string;
  notes: string;
  cancellationReason?: string;
}

export type WeighmentType = 'loading' | 'delivery' | 'check' | 'other';

export interface Weighment extends BaseRecord {
  slipNumber: string;
  weighmentDate: string;
  weighmentTime?: string;
  weighmentType?: WeighmentType;
  tripUid?: string;
  tripNumber?: string;
  dispatchUid?: string;
  vehicleNumber: string;
  weighbridgeName: string;
  weighbridgeLocation?: string;
  unit?: string;
  emptyWeightMT: number;
  grossWeightMT: number;
  netWeightMT: number;
  firstReading?: number;
  secondReading?: number;
  operatorName?: string;
  isManualNetWeight?: boolean;
  manualNetReason?: string;
  isEstimated?: boolean;
  isOfficialLoading?: boolean;
  isOfficialDelivery?: boolean;
  slipAttachmentName?: string;
  slipAttachmentDataUrl?: string;
  notes: string;
}

export interface EwbLineItem {
  id: string;
  productName: string;
  productDesc: string;
  hsnCode: string;
  quantity: number;
  qtyUnit: string;
  taxableAmount: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cessRate: number;
  cessNonadvol?: number;
}

export interface EwbVehicleHistoryEntry {
  id: string;
  timestamp: string;
  previousVehicleNumber: string;
  newVehicleNumber: string;
  previousTransMode: '1' | '2' | '3' | '4';
  newTransMode: '1' | '2' | '3' | '4';
  transDocNumber?: string;
  transDocDate?: string;
  reason: string;
  actor: string;
}

export interface EwayBillRecord extends BaseRecord {
  localRefNumber: string;
  financialYear: string;
  schemaVersion: string;
  sourceType: 'sales_invoice' | 'purchase_invoice' | 'delivery_challan' | 'dispatch' | 'standalone';
  sourceUid?: string;
  sourceNumber?: string;
  sourceSnapshotJson?: string;
  sourceSnapshotSealedAt?: string;
  tripUid?: string;
  dispatchUid?: string;
  status: EwbStatus;
  // Part A — Goods & Document Details
  supplyType: 'O' | 'I';
  subSupplyType: string;
  subSupplyDesc?: string;
  reasonForTransport?: string;
  transactionType?: 1 | 2 | 3 | 4;
  docType: string;
  docNumber: string;
  docDate: string;
  fromGstin: string;
  fromTradeName: string;
  fromAddress: AddressBlock;
  toGstin: string;
  toTradeName: string;
  toAddress: AddressBlock;
  hsnCode: string;
  productName: string;
  productDescription: string;
  quantity: number;
  unit: string;
  items?: EwbLineItem[];
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount?: number;
  otherValue?: number;
  totalInvoiceValue: number;
  // Part B — Transport Details
  transMode: '1' | '2' | '3' | '4';
  transDistanceKm: number;
  transporterId: string;
  transporterName: string;
  vehicleNumber: string;
  vehicleType: 'R' | 'O';
  transDocNumber: string;
  transDocDate: string;
  partBHistory?: EwbVehicleHistoryEntry[];
  // IRN and acknowledgement references: prefilled for new drafts, editable by users, and replaced by imported portal values when available.
  portalEwbNumber?: string;
  portalEwbDate?: string;
  portalAckNumber?: string;
  portalAckDate?: string;
  portalValidFrom?: string;
  portalValidUpto?: string;
  portalStatus?: string;
  portalIrn?: string;
  portalQrData?: string;
  cewbNumber?: string;
  portalExtensionDetails?: string;
  portalImportSource?: string;
  validityRuleVersion?: string;
  validationErrors: string[];
  validationWarnings?: string[];
  portalCheckNotes?: string[];
  exportCount?: number;
  lastExportedAt?: string;
  lastExportId?: string;
  cancellationReason?: string;
  cancelledAt?: string;
  notes: string;
}

export interface EwayBillEvent extends BaseRecord {
  ewayBillUid: string;
  eventType:
    | 'draft_created'
    | 'draft_updated'
    | 'part_a_updated'
    | 'part_b_updated'
    | 'validated'
    | 'validation_failed'
    | 'json_exported'
    | 'vehicle_update_prepared'
    | 'portal_response_imported'
    | 'status_changed'
    | 'duplicated'
    | 'cancelled';
  previousStatus?: EwbStatus;
  newStatus?: EwbStatus;
  source?: 'user' | 'validation' | 'export' | 'portal_import' | 'system';
  summary: string;
  details?: string;
  actor: string;
}

export interface EwayBillExportRecord extends BaseRecord {
  exportRef: string;
  schemaVersion: string;
  exportMode: 'single' | 'bulk';
  recordUids: string[];
  localRefNumbers: string[];
  fileName: string;
  payloadJson: string;
  exportedAt: string;
  notes?: string;
}

export interface EwayBillImportedResponse extends BaseRecord {
  ewayBillUid?: string;
  localRefNumber?: string;
  matchedBy?: 'local_ref' | 'doc_number' | 'ewb_number' | 'manual' | 'unmatched';
  importStatus: 'matched' | 'unmatched' | 'error';
  rawJson: string;
  parsedEwbNumber?: string;
  parsedEwbDate?: string;
  parsedAckNumber?: string;
  parsedAckDate?: string;
  parsedValidFrom?: string;
  parsedValidUpto?: string;
  parsedPortalStatus?: string;
  errorMessage?: string;
  sourceFileName?: string;
  importedAt: string;
}

export type PaymentRecordType =
  | 'customer_receipt'
  | 'supplier_payment'
  | 'transporter_payment'
  | 'other_payment'
  | 'customer_advance'
  | 'supplier_advance'
  | 'transport_advance'
  | 'refund_to_customer'
  | 'refund_from_supplier';

export type PaymentPartyType = 'customer' | 'supplier' | 'transporter' | 'other';
export type PaymentDirection =
  | 'received_from_customer'
  | 'paid_to_supplier'
  | 'paid_to_transporter'
  | 'paid_other'
  | 'refund_paid'
  | 'refund_received';

export type PaymentStatusType = 'posted' | 'reversed' | 'cancelled';

export interface PaymentAllocationEntry {
  invoiceUid: string;
  invoiceNumber: string;
  allocatedAmount: number;
  targetType?: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense';
}

export interface PaymentRecord extends BaseRecord {
  referenceNumber: string;
  financialYear: string;
  paymentType?: PaymentRecordType;
  direction: PaymentDirection;
  partyType: PaymentPartyType;
  partyUid: string;
  partyNameSnapshot: string;
  paymentDate: string;
  currency?: 'INR';
  mode: PaymentMode;
  amount: number;
  allocatedAmount?: number;
  unallocatedAmount?: number;
  allocations: PaymentAllocationEntry[];
  bankAccountDescription?: string;
  bankOrUpiRef?: string;
  upiRef?: string;
  chequeNumber?: string;
  chequeDate?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  linkedReceiptUid?: string;
  linkedReceiptNumber?: string;
  linkedAdvanceUid?: string;
  status?: PaymentStatusType;
  reversalReason?: string;
  reversedAt?: string;
  notes: string;
}

export interface PaymentAllocationRecord extends BaseRecord {
  paymentUid: string;
  paymentRefNumber: string;
  partyType: PaymentPartyType;
  partyUid: string;
  targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense';
  targetUid: string;
  targetNumber: string;
  allocatedAmount: number;
  allocationDate: string;
  status: 'active' | 'reversed';
  reversedAt?: string;
  reversalReason?: string;
}

export interface PaymentEventRecord extends BaseRecord {
  paymentUid: string;
  paymentRefNumber: string;
  eventType:
    | 'created'
    | 'allocated'
    | 'reallocated'
    | 'allocation_reversed'
    | 'reversed'
    | 'cancelled'
    | 'receipt_issued';
  summary: string;
  amount?: number;
  details?: string;
  actor: string;
}

export interface AdvanceRecord extends BaseRecord {
  advanceNumber: string;
  financialYear: string;
  partyType: PaymentPartyType;
  partyUid: string;
  partyNameSnapshot: string;
  advanceDate: string;
  direction: 'received' | 'paid';
  mode: PaymentMode;
  originalAmount: number;
  adjustedAmount: number;
  availableBalance: number;
  paymentUid?: string;
  referenceNumber?: string;
  bankOrUpiRef?: string;
  chequeNumber?: string;
  chequeDate?: string;
  status: 'open' | 'partially_adjusted' | 'fully_adjusted' | 'reversed' | 'cancelled';
  reversalReason?: string;
  reversedAt?: string;
  notes: string;
}

export interface AdvanceAllocationRecord extends BaseRecord {
  advanceUid: string;
  advanceNumber: string;
  partyType: PaymentPartyType;
  partyUid: string;
  targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense';
  targetUid: string;
  targetNumber: string;
  allocatedAmount: number;
  allocationDate: string;
  status: 'active' | 'reversed';
  reversedAt?: string;
  reversalReason?: string;
  notes?: string;
}

export interface ExpenseCategoryRecord extends BaseRecord {
  slug: string;
  label: string;
  isSystem: boolean;
  isTransportCategory: boolean;
  isActive: boolean;
}

export type ExpenseGstTreatment = 'none' | 'taxable_itc_unverified' | 'taxable_itc_eligible' | 'taxable_ineligible' | 'rcm';

export interface ExpenseRecord extends BaseRecord {
  expenseNumber: string;
  financialYear: string;
  expenseDate: string;
  category: ExpenseCategory;
  categoryLabel?: string;
  description?: string;
  amountBeforeGst?: number;
  gstRatePercent?: number | null;
  gstAmount?: number;
  gstTreatment?: ExpenseGstTreatment;
  amount: number; // Total amount (before GST + GST when applicable)
  paidAmount?: number;
  balanceDue?: number;
  paymentStatus?: PaymentStatus;
  paymentMode: PaymentMode;
  paidTo: string;
  vendorUid?: string;
  vendorType?: PaymentPartyType;
  sourceType?: 'manual' | 'lorry_hire' | 'trip';
  sourceUid?: string;
  linkedTripUid?: string;
  linkedTripNumber?: string;
  linkedPurchaseOrderUid?: string;
  linkedPurchaseOrderNumber?: string;
  linkedSalesOrderUid?: string;
  linkedSalesOrderNumber?: string;
  linkedInvoiceUid?: string;
  linkedTransporterUid?: string;
  linkedTransporterName?: string;
  referenceNumber?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  status?: 'posted' | 'cancelled';
  cancellationReason?: string;
  cancelledAt?: string;
  notes: string;
}

export interface ReceiptRecord extends BaseRecord {
  receiptNumber: string;
  financialYear: string;
  paymentUid: string;
  paymentRefNumber?: string;
  customerUid: string;
  customerNameSnapshot: string;
  customerGstinSnapshot?: string;
  customerAddressSnapshot?: AddressBlock;
  receiptDate: string;
  amount: number;
  allocatedAmount?: number;
  unallocatedAdvanceAmount?: number;
  allocations?: PaymentAllocationEntry[];
  mode: PaymentMode;
  referenceNumber?: string;
  amountInWords?: string;
  businessSnapshot: BusinessSnapshot;
  status?: 'issued' | 'reversed' | 'cancelled';
  reversalReason?: string;
  reversedAt?: string;
  notes: string;
}

export interface OpeningBalanceRecord extends BaseRecord {
  uniqueKey: string; // Prevents accidental duplicate opening balances per FY/account/party
  financialYear: string;
  accountType: 'customer' | 'supplier' | 'transporter' | 'cash' | 'bank' | 'other';
  partyUid?: string;
  accountLabel: string;
  effectiveDate: string;
  amount: number;
  balanceType: 'dr' | 'cr';
  sourceDescription: string;
  confirmedByUser: boolean;
  status: 'active' | 'reversed';
  reversalReason?: string;
  reversedAt?: string;
  notes: string;
}

export interface FinancialAdjustmentRecord extends BaseRecord {
  adjustmentNumber: string;
  financialYear: string;
  adjustmentDate: string;
  partyType: 'customer' | 'supplier' | 'transporter';
  partyUid: string;
  partyNameSnapshot: string;
  adjustmentType: 'debit' | 'credit';
  amount: number;
  reason: string;
  linkedDocumentNumber?: string;
  status: 'posted' | 'cancelled';
  cancellationReason?: string;
  cancelledAt?: string;
  notes: string;
}

export interface FinancialReportSettings {
  key: 'financial_settings';
  defaultAgeingAsOfMode: 'today' | 'custom';
  defaultAgeingAsOfDate?: string;
  includeUnverifiedItcInSummary: boolean;
  defaultExpenseGstNote: string;
  updatedAt: string;
}

export interface DocumentSequence {
  id?: number;
  key: string; // e.g., "sales_invoice::2026-27"
  documentType: DocumentSequenceType;
  financialYear: string;
  prefix: string;
  padding: number;
  includeFY: boolean;
  separator: string;
  currentValue: number;
  updatedAt: string;
}

export interface AuditLogEntry {
  id?: number;
  uid: string;
  timestamp: string;
  entityType: string;
  entityUid: string;
  action: 'create' | 'update' | 'finalize' | 'cancel' | 'delete' | 'export' | 'import' | 'backup' | 'restore';
  summary: string;
  details?: string;
}

export interface AppSettings {
  key: string; // primary key, singleton "app_settings"
  activeFinancialYear: string;
  defaultQuantityUnit: 'MT' | 'KG';
  defaultTransactionModel: TransactionModel;
  dateDisplayFormat: 'DD/MM/YYYY' | 'DD MMM YYYY';
  backupReminderDays: number;
  lastBackupAt: string | null;
  showDecimalsInSummary: boolean;
  updatedAt: string;
}

export const ALL_TABLE_NAMES = [
  'businessProfiles',
  'customers',
  'suppliers',
  'products',
  'purchaseOrders',
  'salesOrders',
  'orderFulfillments',
  'purchaseInvoices',
  'salesInvoices',
  'documentSnapshots',
  'documentSequenceHistory',
  'documentRelations',
  'transporters',
  'vehicles',
  'drivers',
  'lorryHires',
  'trips',
  'dispatches',
  'deliveryChallans',
  'weighments',
  'ewayBills',
  'ewayBillEvents',
  'ewayBillExports',
  'ewayBillResponses',
  'payments',
  'paymentAllocations',
  'paymentEvents',
  'advances',
  'advanceAllocations',
  'expenseCategories',
  'expenses',
  'receipts',
  'openingBalances',
  'financialAdjustments',
  'financialSettings',
  'documentSequences',
  'auditLogs',
  'settings',
] as const;

export type TableName = (typeof ALL_TABLE_NAMES)[number];
