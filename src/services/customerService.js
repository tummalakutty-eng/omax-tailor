import { supabase } from "./supabase";
import { normalizeOptionalCurrencyAmount } from "../utils/paymentUtils";

const measurementFields = [1, 2, 3, 4, 5, 6].map((number) => `measurement_${number}`);

function innerPocketValue(value) {
  if (value === "Yes" || value === true) return true;
  if (value === "No" || value === false) return false;
  if (value == null || value === "") return null;
  throw new Error("Inner Pocket must be YES or NO.");
}

function normalizeProfile(customerId, garmentType, profile = {}) {
  const payload = {
    customer_id: customerId,
    garment_type: garmentType,
    updated_at: new Date().toISOString(),
    inner_pocket: innerPocketValue(profile.inner_pocket),
    design_type: null,
    sleeve_type: null,
    pocket_position: null,
  };

  for (const field of measurementFields) {
    const raw = profile[field];
    if (raw === "" || raw == null) {
      payload[field] = null;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || Math.abs(value * 4 - Math.round(value * 4)) > 0.0000001) {
      throw new Error(`${field.replace("_", " ")} must be a non-negative quarter-inch value.`);
    }
    payload[field] = value;
  }

  if (garmentType === "SHIRT") {
    payload.design_type = profile.design_type || null;
    payload.sleeve_type = profile.sleeve_type || null;
    if (payload.design_type && !["CROSS", "PLAIN"].includes(payload.design_type)) {
      throw new Error("Design must be CROSS or PLAIN.");
    }
    if (payload.sleeve_type && !["HALF", "FULL"].includes(payload.sleeve_type)) {
      throw new Error("Sleeve must be HALF or FULL.");
    }
  } else {
    payload.pocket_position = profile.pocket_position || null;
    if (payload.pocket_position && !["FRONT", "SIDE"].includes(payload.pocket_position)) {
      throw new Error("Pocket Position must be FRONT or SIDE.");
    }
  }

  return payload;
}

function profileForForm(row) {
  if (!row) return {};
  return {
    ...Object.fromEntries(measurementFields.map((field) => [field, row[field]])),
    inner_pocket: row.inner_pocket == null ? undefined : row.inner_pocket ? "Yes" : "No",
    design_type: row.design_type || undefined,
    sleeve_type: row.sleeve_type || undefined,
    pocket_position: row.pocket_position || undefined,
  };
}

async function fetchAllCustomers(search) {
  const rows = [];
  const pageSize = 1000;
  for (let start = 0; ; start += pageSize) {
    let query = supabase
      .from("customers")
      .select("customer_id, customer_name, phone_number, created_at, updated_at")
      .order("created_at", { ascending: false })
      .order("customer_id", { ascending: true })
      .range(start, start + pageSize - 1);
    if (search) query = query.or(`customer_name.ilike.%${search}%,phone_number.ilike.%${search}%`);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

async function fetchAllOrderSummaries() {
  const rows = [];
  const pageSize = 1000;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await supabase
      .from("orders")
      .select("order_id, customer_id, order_date")
      .order("order_id", { ascending: true })
      .range(start, start + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

export async function listCustomersPage(search = "", page = 1, pageSize = 12) {
  const term = search.trim();
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.max(1, Math.min(50, Number(pageSize) || 12));
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;

  let query = supabase
    .from("customers")
    .select("customer_id, customer_name, phone_number, created_at, updated_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("customer_id", { ascending: true })
    .range(from, to);
  if (term) query = query.or(`customer_name.ilike.%${term}%,phone_number.ilike.%${term}%`);

  const { data, error, count } = await query;
  if (error) throw error;

  const rows = data || [];
  const ids = rows.map((row) => row.customer_id);
  const quantities = new Map();
  if (ids.length) {
    const { data: orderRows, error: orderError } = await supabase
      .from("orders")
      .select("customer_id, total_amount, order_garments(garment_type, quantity), payments(amount)")
      .in("customer_id", ids);
    if (orderError) throw orderError;
    for (const order of orderRows || []) {
      const totals = quantities.get(order.customer_id) || {
        shirt_quantity: 0,
        pant_quantity: 0,
        total_amount: 0,
        advance_paid: 0,
        has_payment_details: false,
      };
      const totalAmount = Number(order.total_amount || 0);
      totals.total_amount += totalAmount;
      for (const payment of order.payments || []) {
        const amount = Number(payment.amount || 0);
        totals.advance_paid += amount;
        if (amount > 0) totals.has_payment_details = true;
      }
      if (totalAmount > 0) totals.has_payment_details = true;
      for (const garment of order.order_garments || []) {
        const quantity = Math.max(0, Number(garment.quantity || 1));
        if (garment.garment_type === "SHIRT") totals.shirt_quantity += quantity;
        if (garment.garment_type === "PANT") totals.pant_quantity += quantity;
      }
      quantities.set(order.customer_id, totals);
    }
  }

  return {
    rows: rows.map((row) => ({
      ...row,
      ...(quantities.get(row.customer_id) || {
        shirt_quantity: 0,
        pant_quantity: 0,
        total_amount: 0,
        advance_paid: 0,
        has_payment_details: false,
      }),
    })),
    total: count || 0,
  };
}

export async function listCustomers(search = "") {
  const [customers, orders] = await Promise.all([
    fetchAllCustomers(search.trim()),
    fetchAllOrderSummaries(),
  ]);
  const orderStats = new Map();
  for (const order of orders) {
    const current = orderStats.get(order.customer_id) || { total_orders: 0, last_order_date: null };
    current.total_orders += 1;
    if (order.order_date && (!current.last_order_date || order.order_date > current.last_order_date)) {
      current.last_order_date = order.order_date;
    }

    orderStats.set(order.customer_id, current);
  }
  return customers.map((customer) => ({
    ...customer,
    ...(orderStats.get(customer.customer_id) || { total_orders: 0, last_order_date: null }),
  }));
}

export async function getCustomerGarmentQuantities(customerId) {
  const { data, error } = await supabase
    .from("orders")
    .select("order_garments(garment_type, quantity)")
    .eq("customer_id", customerId);
  if (error) throw error;
  return (data || []).reduce((result, order) => {
    for (const garment of order.order_garments || []) {
      const quantity = Math.max(0, Number(garment.quantity || 1));
      if (garment.garment_type === "SHIRT") result.shirt_quantity += quantity;
      if (garment.garment_type === "PANT") result.pant_quantity += quantity;
    }
    return result;
  }, { shirt_quantity: 0, pant_quantity: 0 });
}

export async function getCustomerDetails(customerId) {
  const [detailsResult, ordersResult] = await Promise.all([
    supabase.rpc("get_customer_details", {
      p_customer_id: customerId,
    }),
    supabase
      .from("orders")
      .select("order_id, total_amount, created_at, payments(amount)")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .order("order_id", { ascending: false })
      .limit(1),
  ]);
  if (detailsResult.error) throw detailsResult.error;
  if (ordersResult.error) throw ordersResult.error;
  const data = detailsResult.data;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  const latestOrder = ordersResult.data?.[0] || null;
  const advancePaid = (latestOrder?.payments || []).reduce(
    (total, payment) => total + Number(payment.amount || 0),
    0
  );
  const totalAmount = latestOrder ? Number(latestOrder.total_amount || 0) : 0;
  return {
    customer: {
      customer_id: row.customer_id,
      customer_name: row.customer_name,
      phone_number: row.phone_number,
    },
    quantities: {
      shirt_quantity: Number(row.shirt_quantity || 0),
      pant_quantity: Number(row.pant_quantity || 0),
      shirt_previous_quantities: row.shirt_previous_quantities || [],
      pant_previous_quantities: row.pant_previous_quantities || [],
    },
    payment_details: {
      order_id: latestOrder?.order_id || null,
      total_amount: totalAmount,
      advance_paid: advancePaid,
      has_payment_details: totalAmount > 0 || advancePaid > 0,
    },
    profiles: {
      shirt: {
        measurement_1: row.shirt_measurement_1,
        measurement_2: row.shirt_measurement_2,
        measurement_3: row.shirt_measurement_3,
        measurement_4: row.shirt_measurement_4,
        measurement_5: row.shirt_measurement_5,
        measurement_6: row.shirt_measurement_6,
        design_type: row.shirt_design_type,
        inner_pocket: row.shirt_inner_pocket == null
          ? undefined
          : row.shirt_inner_pocket ? "Yes" : "No",
        sleeve_type: row.shirt_sleeve_type,
      },
      pant: {
        measurement_1: row.pant_measurement_1,
        measurement_2: row.pant_measurement_2,
        measurement_3: row.pant_measurement_3,
        measurement_4: row.pant_measurement_4,
        measurement_5: row.pant_measurement_5,
        measurement_6: row.pant_measurement_6,
        inner_pocket: row.pant_inner_pocket == null
          ? undefined
          : row.pant_inner_pocket ? "Yes" : "No",
        pocket_position: row.pant_pocket_position,
      },
    },
  };
}

export async function getCustomer(customerId) {
  const { data, error } = await supabase.from("customers").select("customer_id, customer_name, phone_number, created_at, updated_at").eq("customer_id", customerId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getCustomerMeasurementProfiles(customerId) {
  const { data, error } = await supabase
    .from("customer_measurement_profiles")
    .select("*")
    .eq("customer_id", customerId);
  if (error) throw error;

  const rows = data || [];
  return {
    shirt: profileForForm(rows.find((row) => row.garment_type === "SHIRT")),
    pant: profileForForm(rows.find((row) => row.garment_type === "PANT")),
  };
}

export async function saveCustomerMeasurementProfiles(customerId, profiles, garmentTypes = ["SHIRT", "PANT"]) {
  if (!customerId) throw new Error("A customer is required to save measurements.");

  const payload = garmentTypes.map((garmentType) =>
    normalizeProfile(
      customerId,
      garmentType,
      profiles[garmentType === "SHIRT" ? "shirt" : "pant"]
    )
  );
  const { error } = await supabase
    .from("customer_measurement_profiles")
    .upsert(payload, { onConflict: "customer_id,garment_type" });
  if (error) throw error;
}

export async function saveCustomer(input, customerId) {
  const payload = {
    customer_name: input.name?.trim() || null,
    phone_number: input.phone?.trim() || null,
  };

  const query = customerId
    ? supabase.from("customers").update(payload).eq("customer_id", customerId).select().single()
    : supabase.from("customers").insert(payload).select().single();
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function saveCustomerEdits(customerId, input) {
  if (!customerId) throw new Error("A customer is required to save changes.");
  const name = input.name?.trim();
  if (!name) throw new Error("Enter the customer name.");

  function normalizeQuantity(value, label, required) {
    if (value === "" || value == null) {
      if (required) throw new Error(`${label} quantity is required.`);
      return null;
    }
    const quantity = Number(value);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new Error(`${label} quantity must be a positive whole number.`);
    }
    return quantity;
  }

  const shirtProfile = normalizeProfile(customerId, "SHIRT", input.profiles.shirt);
  const pantProfile = normalizeProfile(customerId, "PANT", input.profiles.pant);
  const enteredTotal = normalizeOptionalCurrencyAmount(input.totalAmount, "Total Amount");
  const requestedTotal = input.orderId ? enteredTotal ?? 0 : enteredTotal;
  const originalTotal = Number(input.originalTotalAmount || 0);
  const totalAmount = input.orderId && requestedTotal === originalTotal
    ? null
    : requestedTotal;
  const advanceAmount = normalizeOptionalCurrencyAmount(input.advanceAmount, "Advance Amount");
  const previousPaid = Number(input.previousAdvancePaid || 0);
  if (totalAmount !== null && totalAmount < previousPaid) {
    throw new Error("Total amount cannot be less than payments already recorded.");
  }
  if (advanceAmount > 0) {
    const total = totalAmount ?? originalTotal;
    if (previousPaid + advanceAmount > total) {
      throw new Error("Advance amount cannot exceed the remaining order balance.");
    }
  }
  const { error } = await supabase.rpc("edit_customer_with_payment_atomic", {
    p_customer_id: customerId,
    p_customer_name: name,
    p_phone_number: input.phone?.trim() || null,
    p_shirt_profile: shirtProfile,
    p_pant_profile: pantProfile,
    p_shirt_quantity: normalizeQuantity(input.shirtQuantity, "Shirt", input.shirtQuantityEditable),
    p_pant_quantity: normalizeQuantity(input.pantQuantity, "Pant", input.pantQuantityEditable),
    p_total_amount: totalAmount,
    p_advance_amount: advanceAmount,
  });
  if (error) throw error;
}

export async function deleteCustomer(customerId) {
  const { count, error: orderError } = await supabase
    .from("orders")
    .select("order_id", { count: "exact", head: true })
    .eq("customer_id", customerId);
  if (orderError) throw orderError;
  if ((count || 0) > 0) {
    throw new Error("This customer cannot be deleted because one or more orders reference them.");
  }

  const { error } = await supabase
    .from("customers")
    .delete()
    .eq("customer_id", customerId);
  if (error) throw error;
}