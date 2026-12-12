import "./Transactions.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { logAudit } from "../utils/auditLog";

const money = (value) => `₦${Number(value || 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatTransactionStatus = (status) => ({
  completed: "Completed", pending: "Pending", failed: "Failed", reversed: "Reversed",
}[status] || status || "Unknown");

const formatTransactionDate = (date) => date ? new Date(date).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : "—";

const getTransactionDateKey = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const getSaleTotal = (sale) => {
  const storedTotal = Number(sale?.total_selling);
  if (Number.isFinite(storedTotal) && storedTotal > 0) return storedTotal;
  return Number(sale?.selling_price || 0) * Math.max(Number(sale?.quantity || 1), 1);
};

function Transactions({ branchId, onOpenSupplier, onOpenSale, onOpenExpense }) {
  const [filter, setFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("today");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [transactions, setTransactions] = useState([]);
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [openingBalance, setOpeningBalance] = useState(0);
  const [availableCash, setAvailableCash] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const loadRequestRef = useRef(0);

  const loadTransactions = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    const isCurrent = () => requestId === loadRequestRef.current;
    try {
      setLoading(true);
      setError("");
      if (!branchId) {
        if (!isCurrent()) return;
        setTransactions([]); setOpeningBalance(0); setAvailableCash(0); setSelectedTransaction(null);
        return;
      }

      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) throw new Error("Your session has expired. Please sign in again.");
      if (!isCurrent()) return;

      const { data: selectedBranch, error: branchError } = await supabase
        .from("uptrend_branches").select("id,is_default").eq("id", branchId).eq("user_id", user.id).single();
      if (branchError) throw branchError;

      const accountResult = await supabase.rpc("get_or_create_uptrend_finance_account", { p_branch_id: branchId });
      if (accountResult.error) throw accountResult.error;
      const accountRow = Array.isArray(accountResult.data) ? accountResult.data[0] : accountResult.data;
      const accountId = accountRow?.id;
      if (!accountId) throw new Error("The selected branch finance account could not be found.");
      const opening = Number(accountRow?.opening_balance || 0);

      const [
        { data, error: transactionError },
        { data: linkedExpenses, error: expensesError },
        { data: linkedSales, error: salesError },
        { data: supplierPayments, error: supplierPaymentsError },
        { data: supplierPurchases, error: supplierPurchasesError },
        { data: suppliers, error: suppliersError },
        { data: supplierBatches, error: supplierBatchesError },
        { data: supplierAccountTransactions, error: supplierAccountError },
        { data: salePayments, error: salePaymentsError },
      ] = await Promise.all([
        supabase.from("uptrend_finance_transactions").select("id,type,amount,status,category,description,reference,external_reference,metadata,created_at,updated_at,bank_transaction_at").eq("user_id", user.id).eq("branch_id", branchId).eq("account_id", accountId).order("created_at", { ascending: true }),
        supabase.from("expenses").select("id,name,finance_transaction_id").eq("user_id", user.id).eq("branch_id", branchId).not("finance_transaction_id", "is", null),
        supabase.from("sales").select("id,product_name,finance_transaction_id").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_supplier_payments").select("id,purchase_id,supplier_id,amount,payment_date,payment_method,reference,finance_transaction_id").eq("user_id", user.id).eq("branch_id", branchId).not("finance_transaction_id", "is", null),
        supabase.from("uptrend_supplier_purchases").select("id,supplier_id,product_name,description").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_suppliers").select("id,name").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_supplier_purchase_batches").select("id,supplier_id,total_amount,purchase_date,finance_transaction_id").eq("user_id", user.id).eq("branch_id", branchId).not("finance_transaction_id", "is", null),
        supabase.from("uptrend_supplier_account_transactions").select("id,supplier_id,transaction_type,amount,transaction_date,payment_method,finance_transaction_id,reference,notes,created_at").eq("user_id", user.id).eq("branch_id", branchId).not("finance_transaction_id", "is", null),
        supabase.from("uptrend_sale_payments").select("id,sale_id,amount,payment_method,finance_transaction_id,payment_date,created_at").eq("user_id", user.id).eq("branch_id", branchId).not("finance_transaction_id", "is", null),
      ]);
      const queryErrors = [transactionError, expensesError, salesError, supplierPaymentsError, supplierPurchasesError, suppliersError, supplierBatchesError, supplierAccountError, salePaymentsError].filter(Boolean);
      if (queryErrors.length) throw queryErrors[0];
      if (!isCurrent()) return;

      // Calculate physical cash using the existing Dashboard ledger rules.
      const [cashSalesResult, cashExpensesResult, cashSalePaymentsResult, cashSupplierPaymentsResult, cashReturnsResult, cashDebtsResult, cashDebtPaymentsResult, cashFinanceResult] = await Promise.all([
        supabase.from("sales").select("id,total_selling,payment_method").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("expenses").select("amount,payment_method").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_sale_payments").select("sale_id,amount,payment_method,created_at,payment_date").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_supplier_payments").select("amount,payment_method").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_sale_returns").select("refund_amount,refund_method").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_credit_debts").select("id,sale_id").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("uptrend_credit_debt_payments").select("debt_id,amount,payment_method,created_at,payment_date,source_sale_payment_id").eq("user_id", user.id).eq("branch_id", branchId),
        supabase.from("finance_settings").select("opening_balance").eq("user_id", user.id).maybeSingle(),
      ]);
      const cashResults = [cashSalesResult, cashExpensesResult, cashSalePaymentsResult, cashSupplierPaymentsResult, cashReturnsResult, cashDebtsResult, cashDebtPaymentsResult, cashFinanceResult];
      const cashError = cashResults.find((result) => result.error)?.error;
      if (cashError) throw cashError;
      if (!isCurrent()) return;

      const cashSales = cashSalesResult.data || [];
      const cashExpenses = cashExpensesResult.data || [];
      const cashSalePayments = cashSalePaymentsResult.data || [];
      const cashSupplierPayments = cashSupplierPaymentsResult.data || [];
      const cashReturns = cashReturnsResult.data || [];
      const cashDebts = cashDebtsResult.data || [];
      const cashDebtPayments = cashDebtPaymentsResult.data || [];
      const cashBySale = new Map();
      cashSalePayments.forEach((payment) => {
        if (payment.payment_method !== "cash") return;
        cashBySale.set(payment.sale_id, (cashBySale.get(payment.sale_id) || 0) + Number(payment.amount || 0));
      });
      const totalCashSales = cashSales.reduce((sum, sale) => cashBySale.has(sale.id) ? sum + Number(cashBySale.get(sale.id) || 0) : sale.payment_method === "cash" ? sum + Number(sale.total_selling || 0) : sum, 0);
      const totalCashExpenses = cashExpenses.filter((item) => item.payment_method === "cash").reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const totalCashSupplierPayments = cashSupplierPayments.filter((item) => item.payment_method === "cash").reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const totalCashRefunds = cashReturns.filter((item) => item.refund_method === "cash").reduce((sum, item) => sum + Number(item.refund_amount || 0), 0);
      const debtsById = new Map(cashDebts.map((debt) => [debt.id, debt]));
      const totalCashDebtRepayments = cashDebtPayments.reduce((sum, payment) => {
        const method = String(payment.payment_method || "").trim().toLowerCase();
        if (method !== "cash" && method !== "") return sum;
        const debt = debtsById.get(payment.debt_id);
        if (payment.source_sale_payment_id) return sum;
        return sum + Number(payment.amount || 0);
      }, 0);
      const financeRows = data || [];
      const existingCashDeposits = financeRows.filter((t) => t.status === "completed" && t.type === "credit" && String(t.category || "").toLowerCase() === "cash_deposit").reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const existingCashWithdrawals = financeRows.filter((t) => t.status === "completed" && t.type === "debit" && String(t.category || "").toLowerCase() === "cash_withdrawal").reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const cashOpeningBalance = selectedBranch.is_default ? Number(cashFinanceResult.data?.opening_balance || 0) : 0;
      const calculatedCash = cashOpeningBalance + totalCashSales + totalCashDebtRepayments + existingCashWithdrawals - totalCashExpenses - totalCashSupplierPayments - totalCashRefunds - existingCashDeposits;

      const purchasesById = new Map((supplierPurchases || []).map((p) => [p.id, p]));
      const suppliersById = new Map((suppliers || []).map((s) => [s.id, s]));
      const makeSupplierLink = (row, kind) => {
        const supplier = suppliersById.get(row.supplier_id);
        const purchase = row.purchase_id ? purchasesById.get(row.purchase_id) : null;
        const supplierName = supplier?.name || "Supplier";
        const purchaseName = purchase?.product_name || purchase?.description || "Supplier account";
        return {
          ...row, supplierId: row.supplier_id, purchaseId: row.purchase_id || null, supplierName,
          linkedLabel: kind === "batch" ? `Supplier batch purchase: ${supplierName}` : kind === "account" ? `Supplier account: ${supplierName}` : `Supplier payment: ${supplierName}`,
          linkedDetails: kind === "batch"
            ? `Supplier: ${supplierName} • Batch purchase • Date: ${row.purchase_date || "—"} • Total: ${money(row.total_amount)}`
            : kind === "account"
              ? `Supplier: ${supplierName} • ${row.transaction_type || "Account transaction"} • Date: ${row.transaction_date || "—"} • Amount: ${money(row.amount)}${row.reference ? ` • Reference: ${row.reference}` : ""}${row.notes ? ` • ${row.notes}` : ""}`
              : `Supplier: ${supplierName} • Purchase: ${purchaseName} • Payment date: ${row.payment_date || "—"} • Method: ${row.payment_method || "—"}${row.reference ? ` • Reference: ${row.reference}` : ""}`,
        };
      };
      const supplierLinkByTransaction = new Map();
      (supplierPayments || []).forEach((row) => { if (row.finance_transaction_id) supplierLinkByTransaction.set(row.finance_transaction_id, makeSupplierLink(row, "payment")); });
      (supplierBatches || []).forEach((row) => { if (row.finance_transaction_id) supplierLinkByTransaction.set(row.finance_transaction_id, makeSupplierLink(row, "batch")); });
      (supplierAccountTransactions || []).forEach((row) => { if (row.finance_transaction_id) supplierLinkByTransaction.set(row.finance_transaction_id, makeSupplierLink(row, "account")); });
      const expensesByTransaction = new Map((linkedExpenses || []).map((row) => [row.finance_transaction_id, row]));
      const salesByTransaction = new Map((linkedSales || []).map((row) => [row.finance_transaction_id, row]));
      const salePaymentsByTransaction = new Map((salePayments || []).map((row) => [row.finance_transaction_id, row]));
      const salesById = new Map((linkedSales || []).map((row) => [row.id, row]));

      let runningBalance = opening;
      const effectiveOrderedRows = [...financeRows].sort((a, b) => {
        const aDate = new Date(a.bank_transaction_at || a.created_at || 0).getTime();
        const bDate = new Date(b.bank_transaction_at || b.created_at || 0).getTime();
        return aDate - bDate || new Date(a.created_at || 0) - new Date(b.created_at || 0);
      });
      const mapped = effectiveOrderedRows.map((transaction) => {
        const amount = Number(transaction.amount || 0);
        if (transaction.status === "completed") runningBalance += transaction.type === "credit" ? amount : -amount;
        const supplierLink = supplierLinkByTransaction.get(transaction.id);
        const paymentLink = salePaymentsByTransaction.get(transaction.id);
        const directSale = salesByTransaction.get(transaction.id);
        const paymentSale = paymentLink ? salesById.get(paymentLink.sale_id) : null;
        const sale = directSale || paymentSale;
        const expense = expensesByTransaction.get(transaction.id);
        return {
          id: transaction.id, date: transaction.bank_transaction_at || transaction.created_at, createdAt: transaction.created_at, hasVerifiedEffectiveDate: Boolean(transaction.bank_transaction_at), type: transaction.type,
          description: transaction.description || "Financial transaction", category: transaction.category || "Uncategorized",
          reference: transaction.reference || transaction.external_reference || "—", externalReference: transaction.external_reference || "",
          amount, status: transaction.status, balance: runningBalance,
          linked: Boolean(transaction.metadata?.linked_record || expense || sale || supplierLink),
          saleId: sale?.id || null, expenseId: expense?.id || null,
          linkedLabel: supplierLink?.linkedLabel || transaction.metadata?.linked_record_label || (expense ? `Expense: ${expense.name || "Recorded expense"}` : sale ? `Sale: ${sale.product_name || "Recorded sale"}` : ""),
          linkedDetails: supplierLink?.linkedDetails || (paymentLink ? `Sale payment • ${paymentLink.payment_method || "Payment"} • Amount: ${money(paymentLink.amount)}` : ""),
          supplierPayment: supplierLink || null, metadata: transaction.metadata || {},
        };
      }).reverse();
      if (!isCurrent()) return;
      setOpeningBalance(opening);
      setAvailableCash(calculatedCash);
      setTransactions(mapped);
      setSelectedTransaction((current) => current ? mapped.find((row) => row.id === current.id) || mapped[0] || null : mapped[0] || null);
    } catch (loadError) {
      if (!isCurrent()) return;
      console.error("Transactions load failed:", loadError);
      setError(loadError?.message || "Unable to load transactions.");
      setTransactions([]);
      setSelectedTransaction(null);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    loadRequestRef.current += 1;
    setTransactions([]); setSelectedTransaction(null); setOpeningBalance(0); setAvailableCash(0); setPage(1);
    loadTransactions();
    return () => { loadRequestRef.current += 1; };
  }, [branchId, loadTransactions]);

  const totals = useMemo(() => {
    const completed = transactions.filter((item) => item.status === "completed");
    const moneyIn = completed.filter((item) => item.type === "credit").reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const moneyOut = completed.filter((item) => item.type === "debit").reduce((sum, item) => sum + Number(item.amount || 0), 0);
    return { moneyIn, moneyOut, balance: Number(openingBalance || 0) + moneyIn - moneyOut };
  }, [transactions, openingBalance]);

  const visibleTransactions = useMemo(() => {
    const query = search.trim().toLowerCase();
    const today = new Date();
    const todayKey = getTransactionDateKey(today);
    let rangeStart = ""; let rangeEnd = "";
    if (dateFilter === "today") rangeStart = rangeEnd = todayKey;
    else if (dateFilter === "yesterday") { const d = new Date(today); d.setDate(d.getDate() - 1); rangeStart = rangeEnd = getTransactionDateKey(d); }
    else if (dateFilter === "last7days") { const d = new Date(today); d.setDate(d.getDate() - 6); rangeStart = getTransactionDateKey(d); rangeEnd = todayKey; }
    else if (dateFilter === "thisMonth") { rangeStart = getTransactionDateKey(new Date(today.getFullYear(), today.getMonth(), 1)); rangeEnd = todayKey; }
    else if (dateFilter === "lastMonth") { rangeStart = getTransactionDateKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)); rangeEnd = getTransactionDateKey(new Date(today.getFullYear(), today.getMonth(), 0)); }
    else if (dateFilter === "custom") { rangeStart = startDate; rangeEnd = endDate; }
    return transactions.filter((item) => {
      const key = getTransactionDateKey(item.date);
      if (!key || (rangeStart && key < rangeStart) || (rangeEnd && key > rangeEnd)) return false;
      const matchesFilter = filter === "all" || (filter === "credit" && item.type === "credit") || (filter === "debit" && item.type === "debit");
      const category = String(item.category || "").toLowerCase();
      const matchesType = typeFilter === "all" || (typeFilter === "transfers" && category === "transfer") || (typeFilter === "linked" && item.linked) || (typeFilter === "other" && category !== "transfer" && !item.linked);
      const matchesCategory = categoryFilter === "all" || category === categoryFilter;
      const matchesStatus = statusFilter === "all" || item.status === statusFilter;
      const matchesSearch = !query || [item.description, item.category, item.reference, item.externalReference, item.linkedLabel, item.linkedDetails].filter(Boolean).join(" ").toLowerCase().includes(query);
      return matchesFilter && matchesType && matchesCategory && matchesStatus && matchesSearch;
    });
  }, [transactions, filter, dateFilter, startDate, endDate, search, typeFilter, categoryFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(visibleTransactions.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedTransactions = useMemo(() => visibleTransactions.slice((currentPage - 1) * pageSize, currentPage * pageSize), [visibleTransactions, currentPage, pageSize]);
  useEffect(() => { setPage(1); }, [filter, dateFilter, startDate, endDate, search, typeFilter, categoryFilter, statusFilter, pageSize]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  const chartData = useMemo(() => {
    const days = []; const now = new Date();
    for (let index = 13; index >= 0; index -= 1) {
      const date = new Date(now); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - index);
      days.push({ key: getTransactionDateKey(date), label: date.toLocaleDateString("en-NG", { month: "short", day: "numeric" }), moneyIn: 0, moneyOut: 0 });
    }
    const dayMap = new Map(days.map((day) => [day.key, day]));
    transactions.forEach((item) => {
      if (item.status !== "completed") return;
      const day = dayMap.get(getTransactionDateKey(item.date)); if (!day) return;
      if (item.type === "credit") day.moneyIn += Number(item.amount || 0);
      else if (item.type === "debit") day.moneyOut += Number(item.amount || 0);
    });
    const maxFlow = Math.max(1, ...days.flatMap((day) => [day.moneyIn, day.moneyOut]));
    return days.map((day) => ({ ...day, inHeight: day.moneyIn > 0 ? Math.max(4, day.moneyIn / maxFlow * 100) : 0, outHeight: day.moneyOut > 0 ? Math.max(4, day.moneyOut / maxFlow * 100) : 0 }));
  }, [transactions]);

  const runManualTransaction = async ({ type, amount, category, description, reference, auditAction, auditDescription, details }) => {
    const defaultDate = getTransactionDateKey(new Date());
    const effectiveDate = window.prompt("Enter the actual transaction date (YYYY-MM-DD):", defaultDate);
    if (effectiveDate === null) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) || Number.isNaN(new Date(`${effectiveDate}T12:00:00+01:00`).getTime())) {
      throw new Error("Enter a valid transaction date in YYYY-MM-DD format.");
    }
    const effectiveAt = `${effectiveDate}T12:00:00+01:00`;
    const { error: transactionError } = await supabase.rpc("record_uptrend_manual_financial_transaction", { p_type: type, p_amount: amount, p_category: category, p_description: description || null, p_reference: reference || null, p_branch_id: branchId, p_effective_at: effectiveAt });
    if (transactionError) throw transactionError;
    await logAudit({ branchId, action: auditAction, category: "finance", description: auditDescription, amount, currency: "NGN", details });
    await loadTransactions();
    return true;
  };

  const handleDepositCash = async () => {
    if (availableCash <= 0) return window.alert("There is no available cash to deposit.");
    const input = window.prompt(`Cash available: ${money(availableCash)}\n\nEnter deposit amount or type ALL to deposit everything:`);
    if (input === null) return;
    const amount = input.trim().toUpperCase() === "ALL" ? availableCash : Number(input);
    if (!Number.isFinite(amount) || amount <= 0) return window.alert("Enter a valid deposit amount.");
    if (amount > availableCash + 0.001) return window.alert(`You cannot deposit more than your available cash of ${money(availableCash)}.`);
    if (!window.confirm(`Confirm cash deposit?\n\nAmount: ${money(amount)}\n\nThis will reduce Cash at Hand and increase your bank balance by the same amount.`)) return;
    try { setError(""); if (!(await runManualTransaction({ type: "credit", amount, category: "cash_deposit", description: "Cash deposited into bank", auditAction: "cash_deposited_to_bank", auditDescription: `Deposited ${money(amount)} cash into bank`, details: { type: "credit", category: "cash_deposit", source: "Cash at Hand", destination: "Bank account", linked: false, linkStatus: "not_linked" } }))) return; window.alert(`Successfully deposited ${money(amount)} into the bank.`); }
    catch (e) { console.error("Cash deposit failed:", e); setError(e?.message || "Unable to deposit cash into bank."); }
  };

  const handleWithdrawToCash = async () => {
    const bankBalance = Number(totals.balance || 0);
    if (bankBalance <= 0) return window.alert("There is no available bank balance to withdraw.");
    const input = window.prompt(`Available bank balance: ${money(bankBalance)}\n\nEnter amount to withdraw into Cash at Hand:`);
    if (input === null) return;
    const amount = Number(input);
    if (!Number.isFinite(amount) || amount <= 0) return window.alert("Enter a valid withdrawal amount.");
    if (amount > bankBalance + 0.001) return window.alert(`You cannot withdraw more than the available bank balance of ${money(bankBalance)}.`);
    if (!window.confirm(`Confirm Bank to Cash transfer?\n\nAmount: ${money(amount)}\n\nYour bank balance will reduce and Cash at Hand will increase by the same amount. This is an internal transfer, not income.`)) return;
    try { setError(""); if (!(await runManualTransaction({ type: "debit", amount, category: "cash_withdrawal", description: "Cash withdrawn from bank", auditAction: "cash_withdrawn_from_bank", auditDescription: `Withdrew ${money(amount)} from bank into Cash at Hand`, details: { type: "debit", category: "cash_withdrawal", source: "Bank account", destination: "Cash at Hand", internalTransfer: true } }))) return; window.alert(`Successfully transferred ${money(amount)} from bank to Cash at Hand.`); }
    catch (e) { console.error("Bank to cash withdrawal failed:", e); setError(e?.message || "Unable to transfer money from bank to cash."); }
  };

  const handleReceive = async () => {
    const input = window.prompt("Enter amount received:");
    if (input === null) return;
    const amount = Number(input);
    if (!Number.isFinite(amount) || amount <= 0) return window.alert("Enter a valid amount greater than zero.");
    const options = [["sales", "Sales"], ["other_income", "Other Income"], ["cash_starting_balance", "Cash Starting Balance"], ["capital_owner_funding", "Capital / Owner Funding"], ["loan", "Loan"], ["transfer", "Transfer"], ["other", "Other"]];
    const choice = window.prompt(`Select Money In category:\n\n${options.map((x, i) => `${i + 1}. ${x[1]}`).join("\n")}\n\nEnter the number:`);
    if (choice === null) return;
    const selected = options[Number(choice) - 1];
    if (!selected) return window.alert("Invalid category selection.");
    const description = window.prompt("Enter description (optional):");
    if (description === null) return;
    const reference = window.prompt("Enter reference (optional):");
    if (reference === null) return;
    try {
      setError("");
      const saved = await runManualTransaction({
        type: "credit", amount, category: selected[0], description: description.trim(), reference: reference.trim(),
        auditAction: "money_received", auditDescription: `Received ${money(amount)}`,
        details: { type: "credit", category: selected[0], source: "Source not specified", destination: "Business funds", linked: false, linkStatus: "not_linked", relation: null, description: description.trim() || null, reference: reference.trim() || null },
      });
      if (!saved) return;
    } catch (e) {
      console.error("Money In transaction failed:", e);
      setError(e?.message || "Unable to record money received.");
    }
  };

  const handleSend = async () => {
    const input = window.prompt("Enter amount sent:");
    if (input === null) return;
    const amount = Number(input);
    if (!Number.isFinite(amount) || amount <= 0) return window.alert("Enter a valid amount greater than zero.");
    const options = [["expenses", "Expenses"], ["goods_purchase", "Goods Purchase"], ["supplier_payment", "Supplier Payment"], ["savings", "Savings"], ["transfer", "Transfer"], ["other", "Other"]];
    const choice = window.prompt(`Select Money Out category:\n\n${options.map((x, i) => `${i + 1}. ${x[1]}`).join("\n")}\n\nEnter the number:`);
    if (choice === null) return;
    const selected = options[Number(choice) - 1];
    if (!selected) return window.alert("Invalid category selection.");
    const description = window.prompt("Enter description (optional):");
    if (description === null) return;
    const destination = window.prompt("Who or what was the money sent to? (optional):");
    if (destination === null) return;
    const reference = window.prompt("Enter reference (optional):");
    if (reference === null) return;
    try {
      setError("");
      await runManualTransaction({
        type: "debit", amount, category: selected[0], description: description.trim(), reference: reference.trim(),
        auditAction: "money_sent", auditDescription: `Sent ${money(amount)}`,
        details: { type: "debit", category: selected[0], source: "Business funds", destination: destination.trim() || null, linked: false, linkStatus: "not_linked", relation: null, description: description.trim() || null, reference: reference.trim() || null },
      });
    } catch (e) {
      console.error("Money Out transaction failed:", e);
      setError(e?.message || "Unable to record money sent.");
    }
  };

  const handleLinkTransaction = async () => {
    if (!selectedTransaction) return;
    if (selectedTransaction.linked) {
      const supplierLink = selectedTransaction.supplierPayment;
      if (supplierLink?.supplierId && onOpenSupplier) { onOpenSupplier(supplierLink.supplierId, supplierLink.purchaseId || null); setSelectedTransaction(null); }
      else if (selectedTransaction.saleId && onOpenSale) { onOpenSale(selectedTransaction.saleId); setSelectedTransaction(null); }
      else if (selectedTransaction.expenseId && onOpenExpense) { onOpenExpense(selectedTransaction.expenseId); setSelectedTransaction(null); }
      else window.alert("This transaction is linked, but there is no available screen action for that record.");
      return;
    }
    try {
      setError("");
      const { data: { user }, error: authError } = await supabase.auth.getUser(); if (authError) throw authError; if (!user) throw new Error("You must be signed in.");
      const { data: sales, error: salesError } = await supabase.from("sales").select("id,product_name,quantity,selling_price,total_selling,sale_date,payment_method,finance_transaction_id").eq("user_id", user.id).eq("branch_id", branchId).eq("payment_method", "transfer").is("finance_transaction_id", null).order("created_at", { ascending: false });
      if (salesError) throw salesError;
      const eligibleSales = (sales || []).filter((sale) => Math.abs(getSaleTotal(sale) - Number(selectedTransaction.amount || 0)) <= 0.005);
      if (!eligibleSales.length) return window.alert("No unlinked transfer sale matches this transaction's full sale total.");
      const options = eligibleSales.map((sale, i) => `${i + 1}. ${sale.product_name || "Sale"} — ${money(getSaleTotal(sale))} (${Number(sale.quantity || 1)} × ${money(sale.selling_price)}) — ${formatTransactionDate(sale.sale_date)}`).join("\n");
      const choice = window.prompt(`Select the sale to link:\n\n${options}\n\nEnter the number:`); if (choice === null) return;
      const sale = eligibleSales[Number(choice) - 1]; if (!sale) return window.alert("Invalid sale selection.");
      const { error: linkError } = await supabase.rpc("link_uptrend_finance_transaction_to_sale", { p_transaction_id: selectedTransaction.id, p_sale_id: sale.id, p_branch_id: branchId }); if (linkError) throw linkError;
      await logAudit({ branchId, action: "transaction_linked", category: "finance", description: `Linked transaction to sale ${sale.product_name || sale.id}`, entityType: "finance_transaction", entityId: selectedTransaction.id, amount: selectedTransaction.amount, currency: "NGN", details: { transactionId: selectedTransaction.id, saleId: sale.id, saleProduct: sale.product_name || null, saleTotal: getSaleTotal(sale), transactionType: selectedTransaction.type, transactionCategory: selectedTransaction.category, source: "Finance transaction", destination: `Sale: ${sale.product_name || sale.id}`, linked: true, linkStatus: "linked", relation: "finance_transaction_to_sale" } });
      await loadTransactions();
    } catch (e) { console.error("Transaction linking failed:", e); setError(e?.message || "Unable to link transaction."); }
  };

  const firstRow = visibleTransactions.length ? (currentPage - 1) * pageSize + 1 : 0;
  const lastRow = Math.min(currentPage * pageSize, visibleTransactions.length);

  return (
    <div className="inner-page transactions-page">
      <header className="transactions-header">
        <div><div className="transactions-kicker"><span />BANK ACTIVITY</div><h1>Bank Transactions</h1><p>Track money coming into and going out of your business.</p></div>
        <div className="transactions-header-actions"><button type="button" className="transactions-more" aria-label="More transaction actions">•••</button></div>
      </header>

      <section className="transactions-summary">
        <article className="transaction-stat balance">
          <div className="transaction-stat-top"><div className="transaction-stat-icon">▰</div></div>
          <div className="transaction-balance-content"><span>Available Balance</span><strong>{money(totals.balance)}</strong><small>Current bank account balance</small></div>
          <div className="transaction-balance-actions">
            <button type="button" className="transactions-button receive" onClick={handleReceive}><span>＋</span>Add Money</button>
            <button type="button" className="transactions-button send" onClick={handleSend}><span>→</span>Send Money</button>
            <button type="button" className="transactions-button deposit" onClick={handleDepositCash}><span>↓</span>Deposit Cash</button>
            <button type="button" className="transactions-button deposit" onClick={handleWithdrawToCash}><span>↑</span>Withdraw to Cash</button>
          </div>
        </article>
      </section>

      <section className="transactions-workspace">
        <div className="transactions-list-panel">
          <div className="transactions-list-toolbar">
            <div className="transactions-tabs">{[["all", "All Transactions"], ["credit", "Money In"], ["debit", "Money Out"]].map(([id, label]) => <button type="button" key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>{label}</button>)}</div>
            <div className="transactions-filters">
              <select className="transactions-date-filter" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} aria-label="Filter transactions by date">
                <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="last7days">Last 7 Days</option><option value="thisMonth">This Month</option><option value="lastMonth">Last Month</option><option value="custom">Custom Date Range</option><option value="all">All Time</option>
              </select>
              {dateFilter === "custom" && <div className="transactions-custom-dates"><label>From<input type="date" value={startDate} max={endDate || undefined} onChange={(e) => setStartDate(e.target.value)} /></label><label>To<input type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} /></label></div>}
              <button type="button" className="transactions-reset-filter" onClick={() => { setDateFilter("today"); setStartDate(""); setEndDate(""); setFilter("all"); setTypeFilter("all"); setCategoryFilter("all"); setStatusFilter("all"); setSearch(""); }}>Reset Filters</button>
              <label className="transactions-search"><span>⌕</span><input type="search" placeholder="Search bank transactions..." value={search} onChange={(e) => setSearch(e.target.value)} /></label>
              <select aria-label="Transaction type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option value="all">All Types</option><option value="transfers">Transfers</option><option value="linked">Linked Records</option><option value="other">Other</option></select>
              <select aria-label="Transaction category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="all">All Categories</option><option value="sales">Sales</option><option value="expenses">Expenses</option><option value="goods_purchase">Goods Purchase</option><option value="supplier_payment">Supplier Payment</option><option value="savings">Savings</option><option value="other_income">Other Income</option><option value="cash_starting_balance">Cash Starting Balance</option><option value="capital_owner_funding">Capital / Owner Funding</option><option value="loan">Loan</option><option value="transfer">Transfer</option><option value="other">Other</option></select>
              <select aria-label="Transaction status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All Statuses</option><option value="completed">Completed</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="reversed">Reversed</option></select>
              <button type="button" className="transactions-filter-button" aria-label="More filters">⌁</button>
            </div>
          </div>

          <div className="transactions-table-wrap">
            <table className="transactions-table">
              <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Category</th><th>Reference</th><th>Amount</th><th>Status</th><th>Balance</th><th /></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan="9">Loading transactions...</td></tr> : paginatedTransactions.map((transaction) => (
                  <tr key={transaction.id} className={[selectedTransaction?.id === transaction.id ? "selected" : "", transaction.linked ? "linked" : ""].filter(Boolean).join(" ")} onClick={() => setSelectedTransaction(transaction)}>
                    <td>{formatTransactionDate(transaction.date)}</td>
                    <td><span className={`transaction-type ${transaction.type}`}><i>{transaction.type === "credit" ? "↓" : transaction.type === "debit" ? "↑" : "⇄"}</i>{transaction.type === "credit" ? "Money In" : transaction.type === "debit" ? "Money Out" : "Transfer"}{transaction.linked && <span className="transaction-linked-icon" title="Linked transaction" aria-label="Linked transaction">🔗</span>}</span></td>
                    <td className="transaction-description">{transaction.description}</td><td>{transaction.category}</td><td>{transaction.reference}</td>
                    <td className={`transaction-amount ${transaction.type}`}>{transaction.type === "credit" ? "+" : "−"}{money(transaction.amount)}</td>
                    <td><span className={`transaction-status ${transaction.status}`}>● {formatTransactionStatus(transaction.status)}</span></td><td>{money(transaction.balance)}</td>
                    <td><button type="button" className="transaction-row-more" aria-label="Select transaction" onClick={(e) => { e.stopPropagation(); setSelectedTransaction(transaction); }}>•••</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && visibleTransactions.length === 0 && <div className="transactions-empty">{error || "No transactions match your search."}</div>}
            {!loading && error && visibleTransactions.length > 0 && <div className="transactions-empty transactions-error">{error}</div>}
          </div>

          <div className="transactions-pagination">
            <span>Showing {firstRow}–{lastRow} of {visibleTransactions.length} filtered transactions ({transactions.length} total)</span>
            <div>
              <button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹</button>
              <span className="transactions-page-indicator">{currentPage} / {totalPages}</span>
              <button type="button" aria-label="Next page" disabled={currentPage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>›</button>
            </div>
            <select aria-label="Rows per page" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}><option value={10}>10 per page</option><option value={25}>25 per page</option><option value={50}>50 per page</option><option value={100}>100 per page</option></select>
          </div>
        </div>

        <aside className="transaction-details-panel">
          <div className="transaction-details-heading"><div><span>TRANSACTION DETAILS</span><h2>Movement details</h2></div><button type="button" aria-label="Close transaction details" onClick={() => setSelectedTransaction(null)}>×</button></div>
          {selectedTransaction ? <>
            <div className={`transaction-detail-hero ${selectedTransaction.type}`}><div className="transaction-detail-icon">{selectedTransaction.type === "credit" ? "↓" : selectedTransaction.type === "debit" ? "↑" : "⇄"}</div><div><span>{selectedTransaction.type === "credit" ? "Money In" : selectedTransaction.type === "debit" ? "Money Out" : "Transfer"}</span><strong>{selectedTransaction.type === "credit" ? "+" : selectedTransaction.type === "debit" ? "−" : ""}{money(selectedTransaction.amount)}</strong><small>● {formatTransactionStatus(selectedTransaction.status)}</small></div></div>
            <div className="transaction-detail-list"><div><span>Date</span><strong>{formatTransactionDate(selectedTransaction.date)}</strong></div>{!selectedTransaction.hasVerifiedEffectiveDate && <div><span>Date note</span><strong>Original transaction date unavailable; showing record creation date.</strong></div>}<div><span>Description</span><strong>{selectedTransaction.description}</strong></div><div><span>Category</span><strong>{selectedTransaction.category}</strong></div><div><span>Reference</span><strong>{selectedTransaction.reference}</strong></div></div>
            <div className={`transaction-link-card ${selectedTransaction.linked ? "linked" : "unlinked"}`}>
              <span>{selectedTransaction.linked ? "LINKED RECORD" : "UNLINKED TRANSACTION"}</span>
              <strong>{selectedTransaction.linked ? selectedTransaction.linkedLabel : "This bank movement is not linked to another record."}</strong>
              <small>{selectedTransaction.linked ? selectedTransaction.linkedDetails || "This bank transaction is connected to another UpTrend record." : "This transaction can be connected to the related transfer sale."}</small>
              <button type="button" onClick={handleLinkTransaction}>{selectedTransaction.linked ? "View linked record" : "Link transaction"}</button>
            </div>
            <div className="transaction-balance-detail"><div><span>Previous Balance</span><strong>{money(selectedTransaction.balance - (selectedTransaction.type === "credit" ? selectedTransaction.amount : -selectedTransaction.amount))}</strong></div><div><span>New Balance</span><strong>{money(selectedTransaction.balance)}</strong></div></div>
          </> : <div className="transaction-details-empty">Select a transaction to view its details.</div>}
        </aside>
      </section>
    </div>
  );
}

export default Transactions;
