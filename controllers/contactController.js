const { successHelper, errorHelper } = require("../utilities/helpers");
const { sendEmail } = require("../utilities/email");

const submitContactForm = async (req, res) => {
  try {
    const { firstName, lastName, email, phone, message } = req.body;

    if (!firstName || !lastName || !email || !phone || !message) {
      return errorHelper(
        res,
        null,
        "Alle velden zijn verplicht (voornaam, achternaam, e-mail, telefoon, bericht)",
        400
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return errorHelper(res, null, "Ongeldig e-mailadres", 400);
    }

    const adminEmailHTML = `
      <!DOCTYPE html>
      <html lang="nl">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Nieuw Contactformulier Bericht</title>
        <style>
          body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: linear-gradient(135deg, #0a0a0a 0%, #1a1a2e 100%);
            padding: 40px 20px;
            color: #ffffff;
          }
          .container {
            max-width: 600px;
            background: linear-gradient(145deg, #1e1e2e 0%, #252538 100%);
            margin: 0 auto;
            border-radius: 20px;
            overflow: hidden;
            box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
          }
          .header {
            background: linear-gradient(135deg, #ff6600 0%, #ff8c3a 100%);
            padding: 40px 30px;
            text-align: center;
          }
          .header-title {
            font-size: 28px;
            font-weight: 700;
            color: #000;
            margin-bottom: 8px;
          }
          .content {
            padding: 40px 30px;
          }
          .info-section {
            background: rgba(255, 102, 0, 0.08);
            border-left: 4px solid #ff6600;
            padding: 20px;
            border-radius: 10px;
            margin: 20px 0;
          }
          .info-item {
            margin: 15px 0;
            color: #d4d4de;
            font-size: 15px;
            line-height: 1.6;
          }
          .info-label {
            font-weight: 700;
            color: #ff6600;
            display: inline-block;
            min-width: 120px;
          }
          .message-box {
            background: rgba(255, 255, 255, 0.05);
            padding: 20px;
            border-radius: 10px;
            margin: 20px 0;
            border: 1px solid rgba(255, 102, 0, 0.2);
          }
          .message-text {
            color: #ffffff;
            font-size: 15px;
            line-height: 1.8;
            white-space: pre-wrap;
          }
          .footer {
            background: rgba(0, 0, 0, 0.3);
            padding: 30px;
            text-align: center;
            border-top: 1px solid rgba(255, 255, 255, 0.05);
          }
          .footer-text {
            color: #b8b8c8;
            font-size: 13px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="header-title">📧 Nieuw Contactformulier Bericht</div>
          </div>
          <div class="content">
            <div class="info-section">
              <div class="info-item">
                <span class="info-label">Voornaam:</span>
                ${firstName}
              </div>
              <div class="info-item">
                <span class="info-label">Achternaam:</span>
                ${lastName}
              </div>
              <div class="info-item">
                <span class="info-label">E-mail:</span>
                <a href="mailto:${email}" style="color: #ff6600; text-decoration: none;">${email}</a>
              </div>
              <div class="info-item">
                <span class="info-label">Telefoon:</span>
                <a href="tel:${phone}" style="color: #ff6600; text-decoration: none;">${phone}</a>
              </div>
            </div>
            <div class="message-box">
              <div style="color: #ff6600; font-weight: 700; margin-bottom: 10px; font-size: 16px;">Bericht:</div>
              <div class="message-text">${message}</div>
            </div>
          </div>
          <div class="footer">
            <div class="footer-text">
              Dit bericht is verzonden via het contactformulier op de website.
            </div>
          </div>
        </div>
      </body>
      </html>
    `;

    const adminEmailText = `
Nieuw Contactformulier Bericht

Voornaam: ${firstName}
Achternaam: ${lastName}
E-mail: ${email}
Telefoon: ${phone}

Bericht:
${message}
    `;

    const userEmailHTML = `
      <!DOCTYPE html>
      <html lang="nl">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Bedankt voor uw bericht</title>
        <style>
          body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: linear-gradient(135deg, #0a0a0a 0%, #1a1a2e 100%);
            padding: 40px 20px;
            color: #ffffff;
          }
          .container {
            max-width: 600px;
            background: linear-gradient(145deg, #1e1e2e 0%, #252538 100%);
            margin: 0 auto;
            border-radius: 20px;
            overflow: hidden;
            box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
          }
          .header {
            background: linear-gradient(135deg, #ff6600 0%, #ff8c3a 100%);
            padding: 40px 30px;
            text-align: center;
          }
          .header-title {
            font-size: 28px;
            font-weight: 700;
            color: #000;
            margin-bottom: 8px;
          }
          .header-subtitle {
            font-size: 16px;
            color: #1a1a2e;
          }
          .content {
            padding: 40px 30px;
          }
          .greeting {
            font-size: 18px;
            color: #ffffff;
            margin-bottom: 20px;
          }
          .message-text {
            color: #d4d4de;
            font-size: 15px;
            line-height: 1.8;
            margin: 20px 0;
          }
          .info-box {
            background: rgba(255, 102, 0, 0.08);
            border-left: 4px solid #ff6600;
            padding: 20px;
            border-radius: 10px;
            margin: 25px 0;
          }
          .info-title {
            color: #ff6600;
            font-weight: 700;
            font-size: 16px;
            margin-bottom: 15px;
          }
          .review-item {
            margin: 10px 0;
            color: #d4d4de;
            font-size: 14px;
          }
          .review-label {
            color: #ff6600;
            font-weight: 600;
          }
          .contact-section {
            background: rgba(255, 255, 255, 0.05);
            padding: 20px;
            border-radius: 10px;
            margin: 25px 0;
            border: 1px solid rgba(255, 102, 0, 0.2);
          }
          .contact-title {
            color: #ff6600;
            font-weight: 700;
            font-size: 16px;
            margin-bottom: 15px;
          }
          .contact-item {
            margin: 10px 0;
            color: #d4d4de;
            font-size: 14px;
          }
          .contact-link {
            color: #ff6600;
            text-decoration: none;
          }
          .footer {
            background: rgba(0, 0, 0, 0.3);
            padding: 30px;
            text-align: center;
            border-top: 1px solid rgba(255, 255, 255, 0.05);
          }
          .footer-text {
            color: #b8b8c8;
            font-size: 13px;
            margin: 5px 0;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="header-title">✅ Bericht Ontvangen</div>
            <div class="header-subtitle">Bedankt voor uw contact</div>
          </div>
          <div class="content">
            <div class="greeting">
              Beste ${firstName} ${lastName},
            </div>
            <div class="message-text">
              Hartelijk dank voor uw bericht! We hebben uw aanvraag goed ontvangen en zullen deze zo spoedig mogelijk behandelen.
            </div>
            <div class="message-text">
              Een van onze medewerkers zal binnen 1-2 werkdagen contact met u opnemen via e-mail of telefoon.
            </div>
            
            <div class="info-box">
              <div class="info-title">📋 Uw verzonden bericht:</div>
              <div class="review-item">
                <span class="review-label">Naam:</span> ${firstName} ${lastName}
              </div>
              <div class="review-item">
                <span class="review-label">E-mail:</span> ${email}
              </div>
              <div class="review-item">
                <span class="review-label">Telefoon:</span> ${phone}
              </div>
              <div class="review-item">
                <span class="review-label">Bericht:</span>
                <div style="margin-top: 10px; padding: 10px; background: rgba(0,0,0,0.2); border-radius: 5px; white-space: pre-wrap;">${message}</div>
              </div>
            </div>

            <div class="contact-section">
              <div class="contact-title">📞 Direct contact nodig?</div>
              <div class="contact-item">
                <strong>E-mail:</strong> <a href="mailto:info@xxllichtletters.nl" class="contact-link">info@xxllichtletters.nl</a>
              </div>
              <div class="contact-item">
                <strong>Telefoon:</strong> <a href="tel:+31617311040" class="contact-link">+31 6 1731 1040</a>
              </div>
            </div>

            <div class="message-text">
              Met vriendelijke groet,<br>
              <strong style="color: #ff6600;">Team XXL Lichtletters</strong>
            </div>
          </div>
          <div class="footer">
            <div class="footer-text">
              © 2024 XXL Lichtletters. Alle rechten voorbehouden.
            </div>
            <div class="footer-text">
              Deze e-mail is automatisch gegenereerd. Gelieve niet te beantwoorden.
            </div>
          </div>
        </div>
      </body>
      </html>
    `;

    const userEmailText = `
Beste ${firstName} ${lastName},

Hartelijk dank voor uw bericht! We hebben uw aanvraag goed ontvangen en zullen deze zo spoedig mogelijk behandelen.

Een van onze medewerkers zal binnen 1-2 werkdagen contact met u opnemen via e-mail of telefoon.

Uw verzonden bericht:
Naam: ${firstName} ${lastName}
E-mail: ${email}
Telefoon: ${phone}

Bericht:
${message}

Direct contact nodig?
E-mail: info@xxllichtletters.nl
Telefoon: +31 6 1731 1040

Met vriendelijke groet,
Team XXL Lichtletters

---
Deze e-mail is automatisch gegenereerd. Gelieve niet te beantwoorden.
    `;

    const adminEmail = process.env.ADMIN_EMAIL || process.env.SMTP_USER || "info@xxllichtletters.nl";
    
    await sendEmail(
      adminEmail,
      `Nieuw Contactformulier Bericht van ${firstName} ${lastName}`,
      adminEmailText,
      adminEmailHTML,
      email
    );

    await sendEmail(
      email,
      "Bevestiging: Uw bericht is ontvangen - XXL Lichtletters",
      userEmailText,
      userEmailHTML
    );

    return successHelper(
      res,
      null,
      "Uw bericht is succesvol verzonden. We nemen zo spoedig mogelijk contact met u op.",
      200
    );
  } catch (error) {
    console.error("Contact Form Error:", error);
    return errorHelper(
      res,
      error,
      "Bericht verzenden mislukt. Probeer het later opnieuw.",
      500
    );
  }
};

module.exports = {
  submitContactForm,
};