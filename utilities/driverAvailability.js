const Driver = require("../models/driver");

const SHIFT_TIMES = {
  morning: { start: "08:00", end: "12:00" },
  afternoon: { start: "12:00", end: "17:00" },
  evening: { start: "17:00", end: "22:00" }
};

const getDayName = (date) => {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return days[date.getDay()];
};

const timeToMinutes = (timeString) => {
  if (!timeString) return null;
  const [hours, minutes] = timeString.split(":").map(Number);
  return hours * 60 + (minutes || 0);
};

const isTimeInRange = (timeString, startTime, endTime) => {
  const time = timeToMinutes(timeString);
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  
  if (time === null || start === null || end === null) return false;
  
  if (start <= end) {
    return time >= start && time <= end;
  } else {
    return time >= start || time <= end;
  }
};

const isTimeInSelectedSlots = (deliveryTime, timeSlots) => {
  if (!deliveryTime || !timeSlots || timeSlots.length === 0) {
    return false;
  }

  const selectedSlots = timeSlots.filter(slot => slot.isSelected === true);
  
  if (selectedSlots.length === 0) {
    return false;
  }

  for (const slot of selectedSlots) {
    if (slot.startTime && slot.endTime) {
      if (isTimeInRange(deliveryTime, slot.startTime, slot.endTime)) {
        return true;
      }
    } else if (slot.time) {
      const slotTime = timeToMinutes(slot.time);
      const deliveryTimeMinutes = timeToMinutes(deliveryTime);
      if (slotTime !== null && deliveryTimeMinutes !== null) {
        const timeDiff = Math.abs(slotTime - deliveryTimeMinutes);
        if (timeDiff <= 30) {
          return true;
        }
      }
    }
  }

  return false;
};

const isDriverAvailableForOrder = (driver, deliveryDate, deliveryTime, pickupDate = null) => {
  if (!driver.availability || driver.availability.length === 0) {
    return true;
  }

  // Check delivery date availability
  if (deliveryDate) {
    const date = new Date(deliveryDate);
    const dayName = getDayName(date);
    const dayAvailability = driver.availability.find(avail => avail.day === dayName);
    
    if (dayAvailability && dayAvailability.isAvailable === false) {
      return false; // Driver is not available on delivery date
    }
  }

  // Check pickup date availability (if provided)
  if (pickupDate) {
    const pickupDateObj = new Date(pickupDate);
    const pickupDayName = getDayName(pickupDateObj);
    const pickupDayAvailability = driver.availability.find(avail => avail.day === pickupDayName);
    
    if (pickupDayAvailability && pickupDayAvailability.isAvailable === false) {
      return false; // Driver is not available on pickup date
    }
  }

  // If no dates provided, assume available
  if (!deliveryDate && !pickupDate) {
    return true;
  }

  return true;
};

const filterAvailableDrivers = async (drivers, deliveryDate, deliveryTime, pickupDate = null) => {
  const availableDrivers = [];

  for (const driver of drivers) {
    if (isDriverAvailableForOrder(driver, deliveryDate, deliveryTime, pickupDate)) {
      availableDrivers.push(driver);
    }
  }

  return availableDrivers;
};

module.exports = {
  isDriverAvailableForOrder,
  filterAvailableDrivers,
  getDayName,
  timeToMinutes,
  isTimeInRange,
  isTimeInSelectedSlots,
  SHIFT_TIMES
};

