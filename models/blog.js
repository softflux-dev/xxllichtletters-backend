const mongoose = require("mongoose");

const blogSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      unique: true,
    },
    image: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    keywords:{
      type: String,
      default: ""
    },
    metaTitle: {
      type: String,
      default: ""
  },
  metaDescription: {
      type: String,
      default: ""
  }
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Blog", blogSchema);

