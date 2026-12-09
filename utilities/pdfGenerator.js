const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
const { formatDateDDMMYY } = require("./dateTimeHelpers");

const generateQuotePDF = (orderData) => {
  return new Promise((resolve, reject) => {
    try {
      const order = orderData.toObject ? orderData.toObject() : orderData;
      const doc = new PDFDocument({ margin: 40 });

      const filePath = path.join(
        __dirname,
        `../temp/quote_${Date.now()}.pdf`
      );

      const stream = fs.createWriteStream(filePath);
      doc.pipe(stream);

      const logoPath = path.join(__dirname, "../licht-lettersLogo.png");
      if (fs.existsSync(logoPath)) {
        doc.image(logoPath, 40, 40, { width: 150, height: 60 });
        doc.y = 120;
      }

      doc.fontSize(22).text("Offerte Bevestiging", { underline: true });
      doc.moveDown(1.5);

      doc.fontSize(16).text("Klantgegevens", { underline: true });
      doc.moveDown(0.5);

      doc.fontSize(12)
        .text(`Volledige Naam: ${order.customerDetails.fullName}`)
        .text(`E-mail: ${order.customerDetails.email}`)
        .text(`Telefoon: ${order.customerDetails.phoneNumber}`)
        .text(`Stad: ${order.customerDetails.city}`)
        .text(`Adres: ${order.customerDetails.deliveryAddress || "Niet opgegeven"}`);
      doc.moveDown(1.5);

      doc.fontSize(16).text("Bestelgegevens", { underline: true });
      doc.moveDown(0.5);

      const orderTypeText = order.orderType === "Sale" ? "Verkoop" : "Verhuur";
      const paymentStatusText = order.paymentStatus === "pending" ? "In afwachting" : 
                                order.paymentStatus === "paid" ? "Betaald" : 
                                order.paymentStatus === "failed" ? "Mislukt" : order.paymentStatus;

      doc.fontSize(12).text(`Besteltype: ${orderTypeText}`);
      doc.text(`Betalingsstatus: ${paymentStatusText}`);
      doc.text(`Bestelnummer: ${order.orderId}`);
      doc.text(`Aangemaakt op: ${order.createdAt ? formatDateDDMMYY(order.createdAt, "PDF-CreatedAt") : "Niet opgegeven"}`); //datehere
      doc.moveDown(1);

      if (order.orderType === "Sale") {
        const s = order.saleDetails;

        doc.fontSize(16).text("Verkoopdetails", { underline: true });
        doc.moveDown(0.5);

        const saleTypeText = s.saleType === "standard" ? "Standaard" : "Aangepast";

        doc.fontSize(12)
          .text(`Verkooptype: ${saleTypeText}`)
          .text(`Geselecteerde Items: ${s.selectedItems?.join(", ") || "Niet opgegeven"}`)
          .text(`Ingevoerd Item: ${s.enteredItem || "Niet opgegeven"}`)
          .text(`Hoeveelheid: ${s.quantity || 1}`)
          .moveDown(0.5);

        doc.fontSize(14).text("Bestelde Karakters:");
        doc.fontSize(12).text(
          (s.orderedItems || [])
            .map((i) => i.char)
            .join("  |  ")
        );
        doc.moveDown(1);

        doc.fontSize(12)
          .text(`Ontwerptype: ${s.designType || "Niet opgegeven"}`)
          .text(
            `Verwachte Leverdatum: ${
              s.expectedDeliveryDate
                ? formatDateDDMMYY(s.expectedDeliveryDate, "PDF-ExpectedDelivery")
                : "Niet opgegeven"
            }`
          )
          .text(`Voorkeur Kleuren / Lettertypes: ${s.preferredColorsAndFonts || "Niet opgegeven"}`)
          .text(`Ontwerpbeschrijving: ${s.designDescription || "Niet opgegeven"}`)
          .text(`Aanvullende Opmerkingen: ${s.additionalNotes || "Niet opgegeven"}`);

        if (s.referenceImage?.url) {
          doc.moveDown(0.5);
          doc.text(`Referentie Afbeelding URL: ${s.referenceImage.url}`);
        }

        doc.moveDown(1.5);
      }

      if (order.orderType === "Rental") {
        const r = order.rentalDetails;

        doc.fontSize(16).text("Verhuurdetails", { underline: true });
        doc.moveDown(0.5);

        doc.fontSize(12)
          .text(`Geselecteerde Items: ${r.selectedItems?.join(", ") || "Niet opgegeven"}`)
          .text(`Ingevoerd Item: ${r.enteredItem || "Niet opgegeven"}`)
          .text(`Hoeveelheid: ${r.quantity || 1}`)
          .moveDown(0.5);

        doc.fontSize(14).text("Bestelde Karakters:");
        doc.fontSize(12).text(
          (r.orderedItems || [])
            .map((i) => i.char)
            .join(" | ")
        );
        doc.moveDown(1);

        doc.fontSize(12)
          .text(`Evenement Datum: ${r.eventDate ? formatDateDDMMYY(r.eventDate, "PDF-EventDate") : "Niet opgegeven"}`) //datehere
          .text(`Evenement Tijd: ${r.eventTime || "Niet opgegeven"}`)
          .text(`Leverdatum: ${r.deliveryDate ? formatDateDDMMYY(r.deliveryDate, "PDF-DeliveryDate") : "Niet opgegeven"}`) //datehere
          .text(`Levertijd: ${r.deliveryTime || "Niet opgegeven"}`)
          .text(`Ophaaldatum: ${r.pickupDate ? formatDateDDMMYY(r.pickupDate, "PDF-PickupDate") : "Niet opgegeven"}`) //datehere
          .text(`Ophaaltijd: ${r.pickupTime || "Niet opgegeven"}`)
          .text(`Aanvullende Opmerkingen: ${r.additionalNotes || "Niet opgegeven"}`);

        if (r.referenceImage?.url) {
          doc.moveDown(0.5);
          doc.text(`Referentie Afbeelding URL: ${r.referenceImage.url}`);
        }

        doc.moveDown(1.5);

        if (order.orderType === "Rental" && order.priceBreakdown) {
          const pb = order.priceBreakdown;
          const rentalBase = parseFloat(pb.basePrice || 0);
          const rentalSurcharge = parseFloat(pb.rentalSurcharge || 0);
          doc.fontSize(16).text("Verhuurprijsopgave", { underline: true });
          doc.moveDown(0.5);
          doc.fontSize(12)
            .text(`Huurprijs: €${rentalBase.toFixed(2)}`);
          if (rentalSurcharge > 0) {
            doc.text(`Verhuurtoeslag: €${rentalSurcharge.toFixed(2)}`);
          }
          doc.text(`Totaal verhuur: €${(rentalBase + rentalSurcharge).toFixed(2)}`);
          doc.moveDown(1.5);
        }
      }

      if (order.priceBreakdown) {
        const pb = order.priceBreakdown;
        
        console.log("📄 PDF Generator - priceBreakdown:", JSON.stringify(pb, null, 2));
        console.log("📄 PDF Generator - basePriceBreakdown exists:", !!pb.basePriceBreakdown);
        console.log("📄 PDF Generator - basePriceBreakdown is array:", Array.isArray(pb.basePriceBreakdown));
        console.log("📄 PDF Generator - basePriceBreakdown length:", pb.basePriceBreakdown?.length);
        
        doc.fontSize(16).text("Prijsopgave", { underline: true });
        doc.moveDown(0.5);

        if (pb.basePriceBreakdown && Array.isArray(pb.basePriceBreakdown) && pb.basePriceBreakdown.length > 0) {
          doc.fontSize(14).text("Basisprijs Detailopgave", { underline: true });
          doc.moveDown(0.3);
          doc.fontSize(11);
          
          pb.basePriceBreakdown.forEach((item) => {
            doc.text(`${item.character}:`, { continued: true });
            doc.text(` ${item.countPerSet}x per set`, { continued: true });
            doc.text(` × ${item.quantity} set(s)`, { continued: true });
            doc.text(` = ${item.totalQuantity} stuks`, { continued: true });
            doc.text(` @ €${item.pricePerItem.toFixed(2)}`, { continued: true });
            if (item.discount > 0) {
              doc.text(` (${item.discount}% korting van €${item.originalPrice.toFixed(2)})`, { continued: true });
            }
            doc.text(` = €${item.totalPrice.toFixed(2)}`);
          });
          
          doc.moveDown(0.5);
          doc.fontSize(12);
          doc.text(`Basisprijs Totaal: €${parseFloat(pb.basePrice || 0).toFixed(2)}`);
          doc.moveDown(0.5);
        } else if (pb.basePrice) {
          doc.fontSize(12);
          doc.text(`Basisprijs: €${parseFloat(pb.basePrice || 0).toFixed(2)}`);
        }
        
        if (pb.rentalSurcharge && pb.rentalSurcharge > 0) {
          doc.text(`Verhuurtoeslag: €${parseFloat(pb.rentalSurcharge || 0).toFixed(2)}`);
        }
        
        if (pb.deliveryFee && pb.deliveryFee > 0) {
          doc.text(`Bezorgkosten: €${parseFloat(pb.deliveryFee || 0).toFixed(2)}`);
        }
        
        if (pb.transportCost && pb.transportCost > 0 && order.orderType === "Sale") {
          doc.text(`Transportkosten: €${parseFloat(pb.transportCost || 0).toFixed(2)}`);
        }
        
        if (pb.deliveryFee && pb.deliveryFee > 0) {
          doc.text(`Bezorgkosten: €${parseFloat(pb.deliveryFee || 0).toFixed(2)}`);
        }
        
        if (pb.transportBreakdown) {
          doc.moveDown(0.3);
          doc.fontSize(11).fillColor("gray");
          doc.text("Bezorgdetails:", { underline: true });
          const tb = pb.transportBreakdown;
          if (tb.distance !== undefined && tb.distance !== null) {
            doc.text(`   Afstand: ${parseFloat(tb.distance).toFixed(2)} km`);
          }
          if (tb.costPerKm !== undefined && tb.costPerKm !== null) {
            doc.text(`   Kosten per km: €${parseFloat(tb.costPerKm).toFixed(2)}`);
          }
          if (tb.durationMinutes !== undefined && tb.durationMinutes !== null) {
            doc.text(`   Geschatte reistijd: ${tb.durationMinutes} minuten`);
          }
          if (tb.numberOfBoxes !== undefined && tb.numberOfBoxes !== null) {
            doc.text(`   Aantal dozen: ${tb.numberOfBoxes}`);
          }
          if (tb.costPerBox !== undefined && tb.costPerBox !== null) {
            doc.text(`   Kosten per doos: €${parseFloat(tb.costPerBox).toFixed(2)}`);
          }
          if (tb.baseCost !== undefined && tb.baseCost !== null) {
            doc.text(`   Basis transportkosten: €${parseFloat(tb.baseCost).toFixed(2)}`);
          }
          if (tb.totalCost !== undefined && tb.totalCost !== null) {
            doc.text(`   Totaal transportkosten: €${parseFloat(tb.totalCost).toFixed(2)}`);
          }
          doc.fillColor("black");
          doc.fontSize(12);
        }
        
        if (pb.subtotalBeforeVat !== undefined) {
          doc.moveDown(0.5);
          doc.text(`Subtotaal (excl. BTW): €${parseFloat(pb.subtotalBeforeVat || 0).toFixed(2)}`);
        }
        
        if (pb.vat !== undefined) {
          doc.text(`BTW (21%): €${parseFloat(pb.vat || 0).toFixed(2)}`);
        }
        
        doc.moveDown(0.5);
        doc.fontSize(14).fillColor("black");
        if (pb.grandTotal !== undefined) {
          doc.text(`Totaalbedrag: €${parseFloat(pb.grandTotal || order.totalAmount || 0).toFixed(2)}`, { underline: true });
        } else if (order.totalAmount) {
          doc.text(`Totaalbedrag: €${parseFloat(order.totalAmount).toFixed(2)}`, { underline: true });
        }
        doc.fontSize(12);
        
        doc.moveDown(1.5);
      }

      doc.end();
      stream.on("finish", () => resolve(filePath));
    } catch (err) {
      reject(err);
    }
  });
};

module.exports = { generateQuotePDF };
