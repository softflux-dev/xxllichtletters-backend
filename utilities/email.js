const nodemailer = require("nodemailer");
const Order = require("../models/orders");
const { isPastOrderByAmsterdam } = require("./dateTimeHelpers");

const sendEmail = async (to, subject, text, html, cc = null, attachments = [], meta = {}) => {
  console.log("📤 Preparing to send email...");
  console.log("From:", `"XXL Lichtletters" <${process.env.SMTP_USER}>`);
  console.log("To:", to);
  if (cc) console.log("CC:", cc);
  console.log("Subject:", subject);
  console.log("Using SMTP_USER:", process.env.SMTP_USER);
  console.log("Using SMTP_HOST:", process.env.SMTP_HOST);
  console.log("Using SMTP_PORT:", process.env.SMTP_PORT);

  try {
    let orderContext = meta?.order || null;
    if (!orderContext && meta?.orderId) {
      orderContext = await Order.findById(meta.orderId)
        .select("orderId orderType rentalDetails.deliveryDate rentalDetails.eventDate rentalDetails.pickupDate saleDetails.expectedDeliveryDate")
        .lean();
    }

    if (!meta?.bypassPastOrderCheck && orderContext && isPastOrderByAmsterdam(orderContext)) {
      const orderIdForLog = orderContext.orderId || meta.orderId || "unknown";
      console.log(`🔕 Skipping email for past order ${orderIdForLog}`);
      return {
        skipped: true,
        reason: "past_order_suppressed",
        orderId: orderIdForLog,
      };
    }

    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT),
      secure: true, // true for 465, false for other ports
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    const mailOptions = {
      from: `"XXL Lichtletters" <${process.env.SMTP_USER}>`,
      to,
      subject,
      text,
      html,
      attachments,
      replyTo: process.env.SMTP_USER,
      headers: {
        'X-Mailer': 'XXL Lichtletters System',
        'X-Priority': '3',
        'Importance': 'normal',
        'List-Unsubscribe': `<mailto:${process.env.SMTP_USER}?subject=unsubscribe>`,
      },
      messageId: `${Date.now()}-${Math.random().toString(36).substring(7)}@xxllichtletters.nl`,
    };

    if (cc) {
      mailOptions.cc = cc;
    }

    const isCustomerEmail = to !== process.env.ADMIN_EMAIL && to !== process.env.SMTP_USER;
    if (isCustomerEmail) {
      console.log("📧 [CUSTOMER EMAIL] Sending email to customer:", to);
    } else {
      console.log("📧 [ADMIN EMAIL] Sending email to admin:", to);
      if (cc) console.log("📧 [ADMIN EMAIL] CC to customer:", cc);
    }

    const info = await transporter.sendMail(mailOptions);

    if (isCustomerEmail) {
      console.log("✅ [CUSTOMER EMAIL] Email sent successfully to customer:", to);
      console.log("✅ [CUSTOMER EMAIL] Message ID:", info.messageId);
      console.log("✅ [CUSTOMER EMAIL] Response:", info.response);
    } else {
      console.log("✅ [ADMIN EMAIL] Email sent successfully to admin:", to);
      console.log("✅ [ADMIN EMAIL] Message ID:", info.messageId);
    }
    
    return info;
  } catch (error) {
    const isCustomerEmail = to !== process.env.ADMIN_EMAIL && to !== process.env.SMTP_USER;
    
    if (isCustomerEmail) {
      console.error("❌ [CUSTOMER EMAIL] Failed to send email to customer:", to);
      console.error("❌ [CUSTOMER EMAIL] Error:", error.message);
      console.error("❌ [CUSTOMER EMAIL] Error code:", error.code);
      console.error("❌ [CUSTOMER EMAIL] Error response:", error.response);
    } else {
      console.error("❌ [ADMIN EMAIL] Failed to send email to admin:", to);
      console.error("❌ [ADMIN EMAIL] Error:", error.message);
      console.error("❌ [ADMIN EMAIL] Error code:", error.code);
    }
    
    if (error.code === 'EAUTH') {
      console.error("❌ Authentication failed. Please check:");
      console.error("   1. SMTP_USER is your full email address (e.g., yourname@yourdomain.com)");
      console.error("   2. SMTP_PASS is correct (use your email account password)");
      console.error("   3. Email account exists in your Hostinger panel");
      console.error("   4. SMTP settings are correct (smtp.hostinger.com:465)");
    } else if (error.code === 'ECONNECTION') {
      console.error("❌ Connection failed. Please check:");
      console.error("   1. Internet connection is active");
      console.error("   2. Firewall is not blocking port 465");
      console.error("   3. SMTP_HOST is set to: smtp.hostinger.com");
      console.error("   4. SMTP_PORT is set to: 465");
    } else if (error.code === 'EENVELOPE') {
      console.error("❌ Email address error. Please check:");
      console.error("   1. Recipient email address is valid:", to);
      console.error("   2. Email address format is correct");
    }
    
    throw error;
  }
};

module.exports = { sendEmail };