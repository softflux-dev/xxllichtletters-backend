const ejs = require("ejs");
const path = require("path");

const renderEmailTemplate = async (templateName, data = {}) => {
  const filePath = path.join(__dirname, "../views", templateName);

  return await ejs.renderFile(filePath, data);
};

module.exports = { renderEmailTemplate };
