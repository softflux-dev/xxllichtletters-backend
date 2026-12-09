const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);

const processPayment = async (orderId, amount, customerEmail, customerName) => {
  try {
    console.log("🔧 Processing payment:", {
      orderId,
      amount,
      customerEmail,
      customerName,
    });

    const amountInCents = Math.round(amount * 100);

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInCents,
      currency: "eur",
      description: `Order: ${orderId}`,
      metadata: {
        orderId,
        customerEmail,
        customerName,
      },
      receipt_email: customerEmail,
      automatic_payment_methods: {
        enabled: true,
      },
    });

    console.log("🎉 PaymentIntent created:", paymentIntent.id);

    return {
      success: true,
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount,
      currency: "EUR",
      status: paymentIntent.status,
    };
  } catch (error) {
    console.error("❌ Stripe payment error:", error);
    throw new Error(`Payment processing failed: ${error.message}`);
  }
};

const createPaymentIntent = async (orderId, amount, customerEmail, customerName, orderMongoId = null) => {
  try {
    console.log("🔧 Creating Payment Intent:", {
      orderId,
      amount,
      customerEmail,
      customerName,
      orderMongoId,
    });

    const amountInCents = Math.round(amount * 100);

    const metadata = {
      orderId,
      customerEmail,
      customerName,
    };

    if (orderMongoId) {
      metadata.orderMongoId = orderMongoId.toString();
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInCents,
      currency: "eur",
      description: `Order: ${orderId}`,
      metadata,
      receipt_email: customerEmail,
      automatic_payment_methods: {
        enabled: true,
      },
    });

    console.log("🎉 PaymentIntent created:", paymentIntent.id);

    return {
      success: true,
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount,
      currency: "EUR",
      status: paymentIntent.status,
    };
  } catch (error) {
    console.error("❌ Stripe Payment Intent error:", error);
    throw new Error(`Payment Intent creation failed: ${error.message}`);
  }
};

const getPaymentIntentStatus = async (paymentIntentId) => {
  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    
    return {
      status: paymentIntent.status,
      amount: paymentIntent.amount / 100,
      currency: paymentIntent.currency.toUpperCase(),
      paymentIntentId: paymentIntent.id,
    };
  } catch (error) {
    console.error("❌ Error retrieving Payment Intent:", error);
    throw new Error(`Failed to retrieve payment intent: ${error.message}`);
  }
};

const createPaymentLink = async (orderId, amount, customerEmail, customerName, orderMongoId) => {
  try {
    console.log("🔧 Creating Payment Link (Checkout Session):", {
      orderId,
      amount,
      customerEmail,
      customerName,
    });

    const amountInCents = Math.round(amount * 100);

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "eur",
            product_data: {
              name: `Order ${orderId}`,
              description: `Payment for order ${orderId}`,
            },
            unit_amount: amountInCents,
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: `http://localhost:3000/payment/success?session_id={CHECKOUT_SESSION_ID}&orderId=${orderId}`,
      cancel_url: `http://localhost:3000/payment/cancel?orderId=${orderId}`,
      customer_email: customerEmail,
      metadata: {
        orderId,
        orderMongoId: orderMongoId.toString(),
        customerEmail,
        customerName,
      },
      expires_at: Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60),
    });

    console.log("🎉 Checkout Session created:", session.id);
    console.log("🔗 Payment URL:", session.url);

    return {
      success: true,
      paymentLink: session.url,
      sessionId: session.id,
      amount,
      currency: "EUR",
    };
  } catch (error) {
    console.error("❌ Stripe Checkout Session error:", error);
    throw new Error(`Payment link creation failed: ${error.message}`);
  }
};

module.exports = {
  processPayment,
  createPaymentIntent,
  getPaymentIntentStatus,
  createPaymentLink,
};