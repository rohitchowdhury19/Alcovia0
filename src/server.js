const { createApp } = require("./app");

const PORT = Number(process.env.PORT) || 3000;
const { app } = createApp();

app.listen(PORT, () => {
  console.log(`Alcovia assistant tool service listening on port ${PORT}`);
});
