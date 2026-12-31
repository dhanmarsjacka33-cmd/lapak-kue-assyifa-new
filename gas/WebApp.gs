function doGet() {
  const origins = appOrigins_();
  const template = HtmlService.createTemplateFromFile("Bridge");
  template.appOriginJson = JSON.stringify(origins);
  return template.evaluate()
    .setTitle("Lapak Kue Pagi Bridge")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
