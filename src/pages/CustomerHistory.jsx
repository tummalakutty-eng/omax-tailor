import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, Search, UserRound, X } from "lucide-react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import ShirtMeasurements from "./ShirtMeasurements";
import PantMeasurements from "./PantMeasurements";
import {
  getCustomerDetails,
  listCustomersPage,
  saveCustomerEdits,
} from "../services/customerService";
import { decimalToFraction } from "../utils/measurementUtils";
import { formatCurrency } from "../utils/paymentUtils";

function displayMeasurement(value) {
  return value == null || value === "" ? "—" : `${decimalToFraction(value)} in`;
}

function MeasurementGrid({ profile }) {
  return (
    <div className="omax-modal-measurements">
      {[1, 2, 3, 4, 5, 6].map((number) => (
        <div key={number}><span>Measurement {number}</span><strong>{displayMeasurement(profile?.[`measurement_${number}`])}</strong></div>
      ))}
    </div>
  );
}

function makeDraft(details) {
  return {
    name: details.customer?.customer_name || "",
    phone: details.customer?.phone_number || "",
    profiles: {
      shirt: { ...details.profiles.shirt },
      pant: { ...details.profiles.pant },
    },
    shirtQuantity: details.quantities.shirt_quantity > 0
      ? String(details.quantities.shirt_quantity)
      : null,
    pantQuantity: details.quantities.pant_quantity > 0
      ? String(details.quantities.pant_quantity)
      : null,
    shirtQuantityEditable: details.quantities.shirt_quantity > 0,
    pantQuantityEditable: details.quantities.pant_quantity > 0,
    orderId: details.payment_details?.order_id || null,
    totalAmount: details.payment_details?.order_id
      ? String(details.payment_details.total_amount || 0)
      : "",
    originalTotalAmount: details.payment_details?.total_amount || 0,
    previousAdvancePaid: details.payment_details?.advance_paid || 0,
    advanceAmount: "",
  };
}

export default function CustomerHistory() {
  const navigate = useNavigate();
  const location = useLocation();
  const { customerId } = useParams();
  const [searchParams] = useSearchParams();
  const searchInput = useRef(null);
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [modal, setModal] = useState(null);
  const [draft, setDraft] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const savingRef = useRef(false);
  const pageSize = 50;

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const result = await listCustomersPage(search, page, pageSize);
        if (active) {
          setCustomers(result.rows);
          setTotal(result.total);
        }
      } catch (loadError) {
        if (active) setError(loadError.message || "Unable to load customers.");
      } finally {
        if (active) setLoading(false);
      }
    }
    const timeout = window.setTimeout(load, 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [search, page, refreshKey]);

  useEffect(() => {
    if (searchParams.get("focus") === "search") searchInput.current?.focus();
  }, [searchParams]);

  useEffect(() => {
    if (!customerId) {
      setModal(null);
      setDraft(null);
      setEditing(false);
      return;
    }
    let active = true;
    async function loadModal() {
      setModalLoading(true);
      setError("");
      try {
        const details = await getCustomerDetails(customerId);
        if (active) {
          setModal(details);
          setDraft(details ? makeDraft(details) : null);
        }
      } catch (loadError) {
        if (active) setError(loadError.message || "Unable to load customer details.");
      } finally {
        if (active) setModalLoading(false);
      }
    }
    loadModal();
    return () => { active = false; };
  }, [customerId]);

  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape" && customerId) closeModal();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [customerId]);

  function closeModal() {
    setEditing(false);
    setSaveError("");
    navigate("/customers", { replace: true });
  }

  function openCustomer(row, editMode = false) {
    setSuccess("");
    setSaveError("");
    setEditing(editMode);
    navigate(`/customers/${row.customer_id}`);
  }

  function updateDraft(key, value) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateProfile(garment, value) {
    setDraft((current) => ({
      ...current,
      profiles: { ...current.profiles, [garment]: value },
    }));
  }

  async function saveChanges(event) {
    event.preventDefault();
    if (savingRef.current || !draft || !modal) return;
    setSaveError("");
    setSuccess("");
    savingRef.current = true;
    setSaving(true);
    try {
      await saveCustomerEdits(customerId, draft);
      setEditing(false);
      setSuccess("Customer changes saved successfully.");
      setRefreshKey((current) => current + 1);
      try {
        const details = await getCustomerDetails(customerId);
        setModal(details);
        setDraft(makeDraft(details));
      } catch (refreshFailure) {
        setSuccess(`Customer changes were saved, but details could not be refreshed: ${refreshFailure.message || "Close and reopen this customer to reload."}`);
      }
    } catch (saveFailure) {
      setSaveError(saveFailure.message || "Unable to save customer changes. Please try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="omax-customers">
      <div className="page-heading">
        <div><h1>Customers</h1><p>Search and manage customer records</p></div>
        <button className="primary-button" onClick={() => navigate("/customers/new")}><Plus size={18} />Add Customer</button>
      </div>
      {location.state?.notice && <div className="alert success" role="status">{location.state.notice}</div>}
      {success && <div className="alert success" role="status">{success}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}
      <section className="omax-search-panel">
        <div className="omax-search-box"><Search size={20} /><input ref={searchInput} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search by customer name or phone number" /></div>
      </section>
      {loading ? <div className="loading-state"><div className="spinner" />Loading customers...</div> : customers.length ? (
        <div className="omax-customer-grid">
          {customers.map((row) => (
            <article className="omax-customer-card" key={row.customer_id}>
              <button className="omax-customer-open" type="button" onClick={() => openCustomer(row)}>
                <span className="omax-customer-avatar">{(row.customer_name || "C").charAt(0).toUpperCase()}</span>
                <span className="omax-customer-main">
                  <strong>{row.customer_name || "Unnamed customer"}</strong>
                  <small>{row.phone_number || "—"}</small>
                  {row.has_payment_details && <small className="omax-customer-payment">
                    <span>Total {formatCurrency(row.total_amount)}</span>
                    <span>Advance Paid {formatCurrency(row.advance_paid)}</span>
                  </small>}
                </span>
                <span className="omax-customer-counts"><span><b>{row.shirt_quantity}</b> Shirts</span><span><b>{row.pant_quantity}</b> Pants</span></span>
              </button>
              <button className="omax-customer-edit" type="button" aria-label={`Edit ${row.customer_name || "customer"}`} title="Edit customer" onClick={() => openCustomer(row, true)}>
                <Pencil size={17} />
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="omax-empty-state"><UserRound /><h3>No customers found</h3><p>{search ? "Try a different name or phone number." : "Add a customer to get started."}</p></div>
      )}
      {total > pageSize && <div className="omax-pagination"><button className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button className="secondary-button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</button></div>}

      {customerId && (
        <div className="omax-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && closeModal()}>
          <section className={`omax-modal${editing ? " omax-edit-modal" : ""}`} role="dialog" aria-modal="true" aria-label={editing ? "Edit customer" : "Customer details"}>
            <button className="omax-modal-close" type="button" onClick={closeModal} aria-label="Close customer details"><X /></button>
            {success && <div className="alert success" role="status">{success}</div>}
            {modalLoading ? <div className="loading-state"><div className="spinner" />Loading customer details...</div> : modal && draft && (
              editing ? (
                <form onSubmit={saveChanges}>
                  <header className="omax-modal-header"><span className="omax-customer-avatar">{(modal.customer?.customer_name || "C").charAt(0).toUpperCase()}</span><div><h2>Edit Customer</h2><p>Update customer details, reusable measurements, and latest quantities.</p></div></header>
                  {saveError && <div className="alert error" role="alert">{saveError}</div>}
                  <fieldset className="omax-edit-fields" disabled={saving}>
                    <div className="form-grid omax-customer-fields">
                      <label>Customer Name<input required value={draft.name} onChange={(event) => updateDraft("name", event.target.value)} /></label>
                      <label>Phone Number<input type="tel" value={draft.phone} onChange={(event) => updateDraft("phone", event.target.value)} /></label>
                    </div>
                    <section className="omax-modal-garment omax-edit-garment">
                      <ShirtMeasurements value={draft.profiles.shirt} onChange={(value) => updateProfile("shirt", value)} />
                      <label className="omax-quantity-field">Latest order shirt quantity
                        <input type="number" min="1" step="1" required={modal.quantities.shirt_quantity > 0} disabled={modal.quantities.shirt_quantity === 0} value={draft.shirtQuantity || ""} onChange={(event) => updateDraft("shirtQuantity", event.target.value)} />
                      </label>
                      <p className="omax-quantity-history">Current Shirt Quantity: {modal.quantities.shirt_quantity || "—"}<br />Previous Shirt Quantities: {modal.quantities.shirt_previous_quantities.join(", ") || "—"}{modal.quantities.shirt_quantity === 0 && <><br />No shirt order is available to update.</>}</p>
                    </section>
                    <section className="omax-modal-garment omax-edit-garment">
                      <PantMeasurements value={draft.profiles.pant} onChange={(value) => updateProfile("pant", value)} />
                      <label className="omax-quantity-field">Latest order pant quantity
                        <input type="number" min="1" step="1" required={modal.quantities.pant_quantity > 0} disabled={modal.quantities.pant_quantity === 0} value={draft.pantQuantity || ""} onChange={(event) => updateDraft("pantQuantity", event.target.value)} />
                      </label>
                      <p className="omax-quantity-history">Current Pant Quantity: {modal.quantities.pant_quantity || "—"}<br />Previous Pant Quantities: {modal.quantities.pant_previous_quantities.join(", ") || "—"}{modal.quantities.pant_quantity === 0 && <><br />No pant order is available to update.</>}</p>
                    </section>
                    <section className="omax-edit-payment">
                      <h3>Payment Details</h3>
                      {!draft.orderId && <p className="omax-quantity-history">No order is available for payment details.</p>}
                      {draft.orderId && <>
                        <div className="omax-edit-payment-grid">
                          <label>Total Amount (₹)
                            <input type="number" min="0" step="0.01" value={draft.totalAmount} onChange={(event) => updateDraft("totalAmount", event.target.value)} />
                          </label>
                          <label>Add Advance Amount (₹)
                            <input type="number" min="0" step="0.01" value={draft.advanceAmount} onChange={(event) => updateDraft("advanceAmount", event.target.value)} />
                          </label>
                        </div>
                        <p className="omax-quantity-history">
                          Previously Paid: {formatCurrency(draft.previousAdvancePaid)}<br />
                          Remaining Balance: {formatCurrency(Number(draft.totalAmount || 0) - Number(draft.previousAdvancePaid || 0) - Number(draft.advanceAmount || 0))}
                          <br />A new advance is added to payment history; existing payments are preserved.
                        </p>
                      </>}
                    </section>
                  </fieldset>
                  <div className="omax-edit-actions">
                    <button className="secondary-button" type="button" disabled={saving} onClick={() => { setDraft(makeDraft(modal)); setEditing(false); setSaveError(""); }}>Cancel</button>
                    <button className="omax-save-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save Changes"}</button>
                  </div>
                </form>
              ) : (
                <>
                  <header className="omax-modal-header"><span className="omax-customer-avatar">{(modal.customer?.customer_name || "C").charAt(0).toUpperCase()}</span><div><h2>{modal.customer?.customer_name || "Unnamed customer"}</h2><p>{modal.customer?.phone_number || "—"}</p></div></header>
                  <section className="omax-modal-garment"><div className="omax-modal-garment-heading"><h3>Shirt Details</h3></div><p className="omax-quantity-history">Current Shirt Quantity: {modal.quantities.shirt_quantity || "—"}<br />Previous Shirt Quantities: {modal.quantities.shirt_previous_quantities.join(", ") || "—"}</p><MeasurementGrid profile={modal.profiles.shirt} /><div className="omax-modal-options"><span>Design: <b>{modal.profiles.shirt.design_type || "—"}</b></span><span>Inner Pocket: <b>{modal.profiles.shirt.inner_pocket || "—"}</b></span><span>Sleeve: <b>{modal.profiles.shirt.sleeve_type || "—"}</b></span></div></section>
                  <section className="omax-modal-garment"><div className="omax-modal-garment-heading"><h3>Pant Details</h3></div><p className="omax-quantity-history">Current Pant Quantity: {modal.quantities.pant_quantity || "—"}<br />Previous Pant Quantities: {modal.quantities.pant_previous_quantities.join(", ") || "—"}</p><MeasurementGrid profile={modal.profiles.pant} /><div className="omax-modal-options"><span>Inner Pocket: <b>{modal.profiles.pant.inner_pocket || "—"}</b></span><span>Pocket Position: <b>{modal.profiles.pant.pocket_position || "—"}</b></span></div></section>
                  {modal.payment_details?.has_payment_details && <section className="omax-modal-garment omax-payment-readonly">
                    <div className="omax-modal-garment-heading"><h3>Payment Details</h3></div>
                    <div><span>Total Amount</span><strong>{formatCurrency(modal.payment_details.total_amount)}</strong></div>
                    <div><span>Advance Paid</span><strong>{formatCurrency(modal.payment_details.advance_paid)}</strong></div>
                  </section>}
                  <div className="omax-edit-actions"><button className="secondary-button" type="button" onClick={closeModal}>Close</button><button className="primary-button" type="button" onClick={() => { setSuccess(""); setSaveError(""); setEditing(true); }}>Edit Customer</button></div>
                </>
              )
            )}
          </section>
        </div>
      )}
    </div>
  );
}
