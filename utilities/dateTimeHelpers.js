const { DateTime } = require("luxon");

const TZ = "Europe/Amsterdam";

const getAmsterdamDateTime = () => {
  return DateTime.now().setZone(TZ);
};

const toAmsterdamDateTime = (date, context = "UNKNOWN") => {
  if (!date) return null;

  if (DateTime.isDateTime(date)) {
    const dt = date.setZone(TZ);
    return dt.isValid ? dt : null;
  }

  if (date instanceof Date) {
    const dt = DateTime.fromJSDate(date, { zone: TZ });
    return dt.isValid ? dt : null;
  }

  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const dt = DateTime.fromISO(date, { zone: TZ });
    return dt.isValid ? dt : null;
  }

  if (typeof date === "string") {
    const dt = DateTime.fromISO(date, { zone: TZ });
    return dt.isValid ? dt : null;
  }

  return null;
};

/**
 * ✅ SAFE ASSIGNMENT - Never overwrites existing data with null
 * Only updates field if conversion succeeds
 */
const safeAssignISO = (obj, key, value, context) => {
  const dt = toAmsterdamDateTime(value, context);
  if (dt?.isValid) {
    obj[key] = dt.toISO();
  }
  // If invalid, do nothing - preserve original value
};

const toAmsterdamISO = (date) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.toISO() : null;
};

const getAmsterdamStartOfDay = (date = null) => {
  const dt = date ? toAmsterdamDateTime(date) : getAmsterdamDateTime();
  return dt.startOf("day");
};

const getAmsterdamEndOfDay = (date = null) => {
  const dt = date ? toAmsterdamDateTime(date) : getAmsterdamDateTime();
  return dt.endOf("day");
};

const getCalendarDateKey = (date) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.toISODate() : null;
};

const extractTime24Hour = (date) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.toFormat("HH:mm") : null;
};

const formatDateNL = (date, options = DateTime.DATE_MED) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.setLocale("nl").toLocaleString(options) : null;
};

const formatDateEN = (date, options = DateTime.DATE_MED) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.setLocale("en").toLocaleString(options) : null;
};

const formatDateDDMMYY = (date) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.toFormat("dd/MM/yy") : null;
};

const format24Hour = (timeString) => {
  if (!timeString) return null;
  const timeRegex = /^([0-1][0-9]|2[0-3]):[0-5][0-9]$/;
  if (timeRegex.test(timeString)) return timeString;
  
  const [hours, minutes] = timeString.split(':');
  const h = String(parseInt(hours)).padStart(2, '0');
  const m = String(parseInt(minutes || 0)).padStart(2, '0');
  return `${h}:${m}`;
};

const calculateTimeRange = (startTime) => {
  if (!startTime) return null;
  const timeParts = startTime.split(':');
  if (timeParts.length < 2) return startTime;
  
  const hours = parseInt(timeParts[0]);
  const minutes = timeParts[1];
  const formattedStart = `${String(hours).padStart(2, '0')}:${minutes}`;
  const endHours = (hours + 2) % 24;
  const formattedEnd = `${String(endHours).padStart(2, '0')}:${minutes}`;
  return `${formattedStart} - ${formattedEnd}`;
};

const validateTimeFormat = (timeString, fieldName = "Time") => {
  if (!timeString) return { valid: true };
  const timeRegex = /^([0-1][0-9]|2[0-3]):[0-5][0-9]$/;
  if (!timeRegex.test(timeString)) {
    return {
      valid: false,
      error: `${fieldName} moet in 24-uurs formaat zijn (HH:mm), bijvoorbeeld "14:30" of "09:00"`
    };
  }
  return { valid: true };
};

const getAmsterdamDate = () => {
  return getAmsterdamDateTime().toJSDate();
};

const toAmsterdamDate = (date) => {
  const dt = toAmsterdamDateTime(date);
  return dt ? dt.toJSDate() : null;
};

const parseDDMMYYToISO = (dateString) => {
  if (!dateString) return null;
  if (dateString instanceof Date) {
    return DateTime.fromJSDate(dateString, { zone: TZ }).toISODate();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return dateString;
  
  if (/^\d{2}\/\d{2}\/\d{2}$/.test(dateString)) {
    const [day, month, year] = dateString.split('/');
    return `20${year}-${month}-${day}`;
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(dateString)) {
    const [day, month, year] = dateString.split('/');
    return `${year}-${month}-${day}`;
  }
  if (/^\d{2}-\d{2}-\d{2}$/.test(dateString)) {
    const [day, month, year] = dateString.split('-');
    return `20${year}-${month}-${day}`;
  }
  if (/^\d{2}-\d{2}-\d{4}$/.test(dateString)) {
    const [day, month, year] = dateString.split('-');
    return `${year}-${month}-${day}`;
  }
  return null;
};

const isValidDDMMYYFormat = (dateString) => {
  if (!dateString || typeof dateString !== 'string') return false;
  return /^\d{2}[\/\-]\d{2}[\/\-](\d{2}|\d{4})$/.test(dateString);
};

const isPastOrderByAmsterdam = (orderLike) => {
  if (!orderLike || typeof orderLike !== "object") return false;

  const todayStart = getAmsterdamDateTime().startOf("day");
  const isPastDate = (value) => {
    const dt = toAmsterdamDateTime(value, "isPastOrderByAmsterdam");
    return Boolean(dt?.isValid && dt < todayStart);
  };

  const orderType = orderLike.orderType;
  if (orderType === "Rental") {
    return (
      isPastDate(orderLike.rentalDetails?.deliveryDate) ||
      isPastDate(orderLike.rentalDetails?.eventDate) ||
      isPastDate(orderLike.rentalDetails?.pickupDate)
    );
  }

  if (orderType === "Sale") {
    return isPastDate(orderLike.saleDetails?.expectedDeliveryDate);
  }

  // Fallback for partial objects that may not include orderType.
  return (
    isPastDate(orderLike.rentalDetails?.deliveryDate) ||
    isPastDate(orderLike.rentalDetails?.eventDate) ||
    isPastDate(orderLike.rentalDetails?.pickupDate) ||
    isPastDate(orderLike.saleDetails?.expectedDeliveryDate)
  );
};

module.exports = {
  TZ,
  getAmsterdamDateTime,
  toAmsterdamDateTime,
  toAmsterdamISO,
  getAmsterdamStartOfDay,
  getAmsterdamEndOfDay,
  getCalendarDateKey,
  extractTime24Hour,
  formatDateNL,
  formatDateEN,
  formatDateDDMMYY,
  format24Hour,
  calculateTimeRange,
  validateTimeFormat,
  getAmsterdamDate,
  toAmsterdamDate,
  parseDDMMYYToISO,
  isValidDDMMYYFormat,
  safeAssignISO,
  isPastOrderByAmsterdam,
};