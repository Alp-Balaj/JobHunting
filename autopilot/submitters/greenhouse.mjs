// Greenhouse: job-boards.greenhouse.io / boards.greenhouse.io. The application form sits on the posting page.
export default {
  name: 'greenhouse',
  matches: (job) => /(^|\.)greenhouse\.io$/.test(new URL(job.url).hostname),
  applyUrl: (job) => job.url,
  form: ['form#application-form', 'form#application_form', 'form[action*="applications"]', 'form:has(input[type=file])'],
  submit: 'button[type=submit], input[type=submit]',
  confirmed: (page) => /\/confirmation\b/.test(page.url()) || page.locator('text=/thank you for applying|your application has been (submitted|received)/i').first().isVisible().catch(() => false),
};
