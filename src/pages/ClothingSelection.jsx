import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Minus, Plus, Shirt as ShirtIcon, ShoppingBag } from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { getCustomer, getCustomerMeasurementProfiles } from "../services/customerService";
import { supabase } from "../services/supabase";
import { formatCurrency, normalizeOptionalCurrencyAmount } from "../utils/paymentUtils";
import ShirtMeasurements from "./ShirtMeasurements";
import PantMeasurements from "./PantMeasurements";

function formatSaveError(error) {
  if (error?.name === "TypeError" && /failed to fetch/i.test(error.message || "")) {
    return "Could not connect to Supabase. Check your internet connection and Supabase project URL, then try again.";
  }
  const details = [error?.message, error?.details, error?.hint].filter(Boolean);
  return details.length ? details.join(" ") : "Unable to save customer details.";
}

function QuantityControl({ value, onChange }) {
  return (
    <div className="omax-quantity">
      <button type="button" onClick={() => onChange(Math.max(1, value - 1))} disabled={value <= 1} aria-label="Decrease quantity"><Minus size={17} /></button>
      <strong>{value}</strong>
      <button type="button" onClick={() => onChange(value + 1)} aria-label="Increase quantity"><Plus size={17} /></button>
    </div>
  );
}

export default function ClothingSelection() {
  const navigate = useNavigate();
  const location = useLocation();
  const { customerId } = useParams();
  const draftCustomer = location.state?.draftCustomer;
  const [step, setStep] = useState(2);
  const [selected, setSelected] = useState({ shirt: false, pant: false });
  const [quantities, setQuantities] = useState({ shirt: 1, pant: 1 });
  const [profiles, setProfiles] = useState({ shirt: {}, pant: {} });
  const [payment, setPayment] = useState({ totalAmount: "", advanceAmount: "" });
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [loading, setLoading] = useState(Boolean(customerId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const savingRef = useRef(false);

  useEffect(() => {
    if (!customerId) return;
    let active = true;
    async function load() {
      try {
        const [customer, savedProfiles] = await Promise.all([
          getCustomer(customerId),
          getCustomerMeasurementProfiles(customerId),
        ]);
        if (!customer) throw new Error("Customer was not found.");
        if (active) {
          setProfiles(savedProfiles);
          setLoading(false);
        }
      } catch (loadError) {
        if (active) {
          setError(loadError.message || "Unable to load customer.");
          setLoading(false);
        }
      }
    }
    load();
    return () => { active = false; };
  }, [customerId]);

  function toggle(type) {
    setSelected((current) => ({ ...current, [type]: !current[type] }));
  }

  function continueToMeasurements() {
    setError("");
    if (!selected.shirt && !selected.pant) {
      setError("Select at least one garment.");
      return;
    }
    setStep(3);
  }

  async function save() {
    if (savingRef.current) return;
    if (!customerId && !draftCustomer) {
      setError("Customer information is missing.");
      return;
    }
    let totalAmount;
    let advanceAmount;
    try {
      totalAmount = normalizeOptionalCurrencyAmount(payment.totalAmount, "Total Amount");
      advanceAmount = normalizeOptionalCurrencyAmount(payment.advanceAmount, "Advance Amount");
      if (totalAmount !== null && advanceAmount !== null && advanceAmount > totalAmount) {
        throw new Error("Advance amount cannot exceed the total amount.");
      }
    } catch (validationError) {
      setError(validationError.message);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      if (customerId) throw new Error("This flow is for creating a new customer.");
      const garments = [
        ...(selected.shirt ? [{
          garment_type: "SHIRT",
          quantity: quantities.shirt,
          measurements: profiles.shirt,
        }] : []),
        ...(selected.pant ? [{
          garment_type: "PANT",
          quantity: quantities.pant,
          measurements: profiles.pant,
        }] : []),
      ];
      const { data, error: saveError } = await supabase.rpc("create_customer_order_with_payment_atomic", {
        p_customer_name: draftCustomer.name,
        p_phone_number: draftCustomer.phone,
        p_garments: garments,
        p_order_date: new Date().toISOString(),
        p_order_status: "PENDING",
        p_notes: null,
        p_total_amount: totalAmount,
        p_advance_amount: advanceAmount,
      });
      if (saveError) throw saveError;
      const created = Array.isArray(data) ? data[0] : data;
      if (!created?.created_customer_id || !created?.created_order_id) {
        throw new Error("Supabase did not confirm the customer and order were created.");
      }
      navigate("/customers", { replace: true, state: { notice: "Customer and measurements saved successfully." } });
    } catch (saveError) {
      setError(formatSaveError(saveError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (loading) return <div className="loading-state"><div className="spinner" />Loading customer...</div>;

  return (
    <div className="omax-simple-flow omax-garment-flow">
      <button className="omax-back-link" type="button" onClick={() => step === 3 ? setStep(2) : navigate("/customers/new")}><ArrowLeft size={17} />{step === 3 ? "Garments" : "Back"}</button>
      <div className="omax-flow-heading">
        <span className="omax-step-label">STEP {step} OF 3</span>
        <h1>{step === 2 ? "Select Garments" : "Enter Measurements"}</h1>
        <p>{step === 2 ? "Choose one or both garments and set quantity." : "Measurements are optional. One set applies to every garment of that type."}</p>
      </div>
      {error && !paymentOpen && <div className="alert error" role="alert">{error}</div>}

      {step === 2 && (
        <div className="omax-garment-grid">
          {[
            { type: "shirt", label: "Shirt", icon: ShirtIcon },
            { type: "pant", label: "Pant", icon: ShoppingBag },
          ].map(({ type, label, icon: Icon }) => (
            <section className={`omax-garment-card ${selected[type] ? "selected" : ""}`} key={type}>
              <button type="button" className="omax-garment-select" onClick={() => toggle(type)} aria-pressed={selected[type]}>
                <Icon size={54} />
                <strong>{label}</strong>
                {selected[type] && <span className="omax-selected-mark"><Check size={16} /></span>}
              </button>
              {selected[type] && <div className="omax-quantity-row"><span>Quantity</span><QuantityControl value={quantities[type]} onChange={(value) => setQuantities((current) => ({ ...current, [type]: value }))} /></div>}
            </section>
          ))}
          <button className="primary-button omax-flow-next" type="button" onClick={continueToMeasurements}>Continue <Check size={18} /></button>
        </div>
      )}

      {step === 3 && (
        <div className="omax-measurements-flow">
          {selected.shirt && <ShirtMeasurements value={profiles.shirt} onChange={(shirt) => setProfiles((current) => ({ ...current, shirt }))} title="Shirt Measurements" />}
          {selected.pant && <PantMeasurements value={profiles.pant} onChange={(pant) => setProfiles((current) => ({ ...current, pant }))} title="Pant Measurements" />}
          <button className="primary-button omax-flow-next" type="button" disabled={saving} onClick={() => { setError(""); setPaymentOpen(true); }}>OK</button>
        </div>
      )}

      {paymentOpen && <div className="omax-payment-backdrop" role="dialog" aria-modal="true" aria-labelledby="omax-payment-title">
        <section className="omax-payment-dialog">
          <header className="omax-payment-heading">
            <h2 id="omax-payment-title">Payment Details</h2>
            <p>Payment information is optional.</p>
          </header>
          {error && <div className="alert error" role="alert">{error}</div>}
          <div className="omax-payment-fields">
            <label>Total Amount (₹)
              <input
                type="number"
                min="0"
                step="0.01"
                value={payment.totalAmount}
                onChange={(event) => { setPayment((current) => ({ ...current, totalAmount: event.target.value })); setError(""); }}
              />
            </label>
            <label>Advance Amount (₹)
              <input
                type="number"
                min="0"
                step="0.01"
                value={payment.advanceAmount}
                onChange={(event) => { setPayment((current) => ({ ...current, advanceAmount: event.target.value })); setError(""); }}
              />
            </label>
          </div>
          <div className="omax-payment-balance">
            <span>Remaining Balance</span>
            <strong>
              {payment.totalAmount.trim() === ""
                ? "—"
                : formatCurrency(Number(payment.totalAmount) - (Number(payment.advanceAmount) || 0))}
            </strong>
          </div>
          <div className="omax-payment-actions">
            <button type="button" className="secondary-button" disabled={saving} onClick={() => { setError(""); setPaymentOpen(false); }}>Back</button>
            <button type="button" className="omax-payment-confirm" disabled={saving} onClick={save}>{saving ? "Saving..." : "OK"}</button>
          </div>
        </section>
      </div>}
    </div>
  );
}
