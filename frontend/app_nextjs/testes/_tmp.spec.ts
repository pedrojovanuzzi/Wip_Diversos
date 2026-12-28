import { test, expect } from "@playwright/test";
for (const tema of ["claro", "escuro"]) test(`periodo ${tema}`, async ({ page }) => {
  await page.context().addCookies([
    { name: "user", value: encodeURIComponent(JSON.stringify("teste-n2")), url: "http://localhost:3060" },
    { name: "tema", value: tema, url: "http://localhost:3060" }]);
  await page.goto("/chamados/fila?tecnicos=3");
  const de = page.getByLabel("De", { exact: true }), ate = page.getByLabel("Até", { exact: true });
  await expect(page.getByText("Fechados nos últimos 30 dias, por assunto")).toBeVisible();
  console.log("padrao", await de.inputValue(), await ate.inputValue());
  await de.fill("2026-10-05"); await page.waitForURL(/fechados_de=2026-10-05/);
  await ate.fill("2026-10-20"); await page.waitForURL(/fechados_ate=2026-10-20/);
  await expect(page).toHaveURL(/tecnicos=3/);
  await expect(page.getByText("Fechados no período, por assunto")).toBeVisible();
  await de.fill("2026-10-25"); await expect(page.getByText("O início está depois do fim.")).toBeVisible();
  await expect(page).toHaveURL(/fechados_de=2026-10-05/);
  await de.click(); await page.keyboard.press("Home");
  await de.fill("2026-10-05");
  const s = page.locator("section", { hasText: "Fechados no período" }).last();
  await s.screenshot({ path: `testes/resultados/_${tema}.png` });
  await page.setViewportSize({ width: 375, height: 800 });
  await s.screenshot({ path: `testes/resultados/_${tema}_cel.png` });
  await page.goBack(); await expect(ate).not.toHaveValue("2026-10-20");
  await page.getByRole("button", { name: "Últimos 30 dias" }).click();
  await expect(page).not.toHaveURL(/fechados/); await expect(page.getByText("Fechados nos últimos 30 dias, por assunto")).toBeVisible();
  console.log("volta", await de.inputValue(), await ate.inputValue());
});
