const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
const Order = require("../models/orders");
const { createNotification, checkAndNotifyOverbookedItems } = require("../utilities/notifications");
const { successHelper, errorHelper } = require("../utilities/helpers");

const handleStripeWebhook = async (req, res) => {
  const sig = req.headers["stripe-signature"];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
  } catch (err) {
    return res.status(400).send(`Webhook Fout: ${err.message}`);
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      const { orderMongoId, orderId } = session.metadata || {};

      let order = null;
      if (orderMongoId) {
        order = await Order.findById(orderMongoId);
      }
      if (!order && orderId) {
        order = await Order.findOne({ orderId });
      }

      if (order && order.paymentStatus !== "paid") {
        order.paymentStatus = "paid";
        order.stripeCheckoutSessionId = session.id;
        if (session.payment_intent) {
          order.stripePaymentIntentId = session.payment_intent;
        }
        
        if (order.orderType === "Rental" && order.orderStatus?.rental === "planned") {
          order.orderStatus.rental = "active";
        }
        if (order.orderType === "Sale" && order.orderStatus?.sale === "new") {
          order.orderStatus.sale = "planned";
        }
        
        await order.save();

        await createNotification(
          `Payment Received - ${order.orderId}`,
          `Payment of €${(session.amount_total / 100).toFixed(2)} received for order ${order.orderId}`,
          `Payment Confirmed for Order ${order.orderId}`,
          order._id,
          "payment_success"
        );

        try {
          await checkAndNotifyOverbookedItems(order);
        } catch (overbookedError) {
          console.error("Failed to check overbooked items:", overbookedError);
        }
      }
    }

    if (event.type === "payment_intent.succeeded") {
      const paymentIntent = event.data.object;
      const { orderMongoId, orderId } = paymentIntent.metadata || {};

      let order = null;
      if (orderMongoId) {
        order = await Order.findById(orderMongoId);
      }
      if (!order && orderId) {
        order = await Order.findOne({ orderId });
      }

      if (order && order.paymentStatus !== "paid") {
        order.paymentStatus = "paid";
        order.stripePaymentIntentId = paymentIntent.id;
        
        if (order.orderType === "Rental" && order.orderStatus?.rental === "planned") {
          order.orderStatus.rental = "active";
        }
        if (order.orderType === "Sale" && order.orderStatus?.sale === "new") {
          order.orderStatus.sale = "planned";
        }
        
        await order.save();

        await createNotification(
          `Payment Received - ${order.orderId}`,
          `Payment of €${(paymentIntent.amount / 100).toFixed(2)} received for order ${order.orderId}`,
          `Payment Confirmed for Order ${order.orderId}`,
          order._id,
          "payment_success"
        );

        try {
          await checkAndNotifyOverbookedItems(order);
        } catch (overbookedError) {
          console.error("Failed to check overbooked items:", overbookedError);
        }
      }
    }

    if (event.type === "payment_intent.payment_failed") {
      const paymentIntent = event.data.object;
      const { orderMongoId, orderId } = paymentIntent.metadata || {};

      let order = null;
      if (orderMongoId) {
        order = await Order.findById(orderMongoId);
      }
      if (!order && orderId) {
        order = await Order.findOne({ orderId });
      }

      if (order) {
        console.log(`Payment failed for order ${order.orderId}: ${paymentIntent.last_payment_error?.message || "Unknown error"}`);
        
        await createNotification(
          `Payment Failed - ${order.orderId}`,
          `Payment attempt failed for order ${order.orderId}. Reason: ${paymentIntent.last_payment_error?.message || "Payment declined"}`,
          `Payment Failed for Order ${order.orderId}`,
          order._id,
          "payment_failed"
        );
      }
    }

    res.json({ received: true });
  } catch (error) {
    console.error("Webhook handler error:", error);
    res.status(500).json({ error: "Webhook handler mislukt" });
  }
};



module.exports = { handleStripeWebhook };

