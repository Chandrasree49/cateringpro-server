import "dotenv/config";
import express from "express";

const app = express();
const port = Number(process.env.PORT) || 5000;

app.get("/", (_req, res) => {
  res.send("CaterPro API is running!");
});

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
