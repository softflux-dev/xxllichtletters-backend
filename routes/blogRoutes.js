const express = require("express");
const router = express.Router();
const {
  createBlog,
  getAllBlogs,
  getAllBlogsUnpaginated,
  getBlogBySlug,
  getBlogById,
  updateBlog,
  deleteBlog,
} = require("../controllers/blogController");

router.post("/create", createBlog);
router.get("/all", getAllBlogs);
router.get("/all-unpaginated", getAllBlogsUnpaginated);
router.put("/update/:id", updateBlog);
router.delete("/delete/:id", deleteBlog);
router.get("/slug/:slug", getBlogBySlug);
router.get("/:id", getBlogById); 

module.exports = router;

