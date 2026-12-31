import { env } from '../config/env.js';
import { embedText } from '../services/embedding.service.js';
import { cosineSimilarity } from '../services/duplicate.service.js';
import { compareDuplicateCandidate } from '../services/duplicateCompare.service.js';

const oldDuplicatePairs = [
  {
    id: 'dup-login-500',
    a: 'Title: Login fails with 500 error\nSummary: Clicking the login button shows a server error page and the user cannot sign in.',
    b: 'Title: Sign in button returns internal server error\nSummary: Submitting valid credentials on the login page gives an HTTP 500 error and no dashboard loads.',
  },
  {
    id: 'dup-reset-email',
    a: 'Title: Password reset email never arrives\nSummary: After requesting a password reset, the reset email is not received in the inbox.',
    b: 'Title: Reset link email not delivered\nSummary: Users ask for a password reset link but no email arrives so they cannot reset the password.',
  },
  {
    id: 'dup-double-charge',
    a: 'Title: Payment charged twice\nSummary: Submitting the checkout form once creates two card charges for the same order.',
    b: 'Title: Duplicate card charge at checkout\nSummary: A single order placement results in the customer being billed two times on their card.',
  },
  {
    id: 'dup-hinglish-login-hang',
    a: 'Title: Login button dabane par page hang ho jata hai\nSummary: Login page par login button click karte hi screen freeze ho jati hai aur kuch load nahi hota.',
    b: 'Title: Sign in button click karte hi screen freeze\nSummary: User login page par credentials dalta hai aur sign in button dabata hai to page hang ho jata hai.',
  },
  {
    id: 'dup-hinglish-reset-mail',
    a: 'Title: Mera password reset email nahi aa raha\nSummary: Password reset request karne ke baad email inbox mein nahi aata.',
    b: 'Title: Password reset ka mail nahi mil raha\nSummary: Forgot password link click karne par reset email deliver nahi hota aur password change nahi ho pata.',
  },
  {
    id: 'dup-hinglish-cart',
    a: 'Title: Cart mein item add nahi ho raha\nSummary: Product page par add to cart button dabane se item cart mein add nahi hota.',
    b: 'Title: Add to cart button kaam nahi kar raha\nSummary: Item ko cart mein dalne ke liye button click karte hain lekin cart empty rehta hai.',
  },
  {
    id: 'dup-filter-reset',
    a: 'Title: Category filter resets after page refresh\nSummary: Selecting a category in the product filter then reloading the page clears the selected filter.',
    b: 'Title: Selected filter disappears on reload\nSummary: Product category filter is lost after refreshing the browser and all products are shown again.',
  },
  {
    id: 'dup-mobile-nav',
    a: 'Title: Mobile menu does not open on iPhone Safari\nSummary: Tapping the hamburger navigation icon on iPhone Safari does nothing.',
    b: 'Title: Hamburger navigation unresponsive on iOS Safari\nSummary: On mobile Safari the nav menu will not open when the menu button is tapped.',
  },
  {
    id: 'dup-avatar-large-png',
    a: 'Title: Avatar upload fails for PNG files larger than 2MB\nSummary: Uploading a profile picture as a PNG over 2MB is rejected with an error.',
    b: 'Title: Profile picture upload rejects large PNG images\nSummary: Users cannot upload a PNG avatar bigger than two megabytes because the upload fails.',
  },
  {
    id: 'dup-order-status-email',
    a: 'Title: Order status update emails are not sent\nSummary: Customers never receive email notifications when their order status changes.',
    b: 'Title: No email notifications for order status changes\nSummary: When an order moves to shipped or delivered, the customer gets no status update email.',
  },
];

const oldNonDuplicatePairs = [
  {
    id: 'nondup-login-hang-vs-500',
    a: 'Title: Login button dabane par page hang ho jata hai\nSummary: Login page par login button click karte hi screen freeze ho jati hai aur kuch load nahi hota.',
    b: 'Title: Login fails with 500 error\nSummary: Clicking the login button shows a server error page and the user cannot sign in.',
  },
  {
    id: 'nondup-reset-email-vs-expired-link',
    a: 'Title: Password reset email never arrives\nSummary: After requesting a password reset, the reset email is not received in the inbox.',
    b: 'Title: Password reset link expires immediately\nSummary: The reset email arrives but the password reset link says expired as soon as it is opened.',
  },
  {
    id: 'nondup-double-charge-vs-declined',
    a: 'Title: Payment charged twice\nSummary: Submitting the checkout form once creates two card charges for the same order.',
    b: 'Title: Card payment declined at checkout\nSummary: Checkout fails because the card is declined and the order is not placed.',
  },
  {
    id: 'nondup-hinglish-login-logout',
    a: 'Title: Login button dabane par page hang ho jata hai\nSummary: Login page par login button click karte hi screen freeze ho jati hai aur kuch load nahi hota.',
    b: 'Title: Login button dabane par user logout ho jata hai\nSummary: Login button click karte hi user turant logout ho jata hai aur login page par wapas aa jata hai.',
  },
  {
    id: 'nondup-hinglish-email-vs-sms',
    a: 'Title: Mera password reset email nahi aa raha\nSummary: Password reset request karne ke baad email inbox mein nahi aata.',
    b: 'Title: Mera OTP SMS nahi aa raha\nSummary: Phone number verify karne ke liye OTP SMS nahi milta.',
  },
  {
    id: 'nondup-cart-add-vs-quantity',
    a: 'Title: Cart mein item add nahi ho raha\nSummary: Product page par add to cart button dabane se item cart mein add nahi hota.',
    b: 'Title: Cart mein item quantity update nahi ho rahi\nSummary: Cart page par plus button dabane se product quantity nahi badhti.',
  },
  {
    id: 'nondup-filter-reset-vs-sorting',
    a: 'Title: Category filter resets after page refresh\nSummary: Selecting a category in the product filter then reloading the page clears the selected filter.',
    b: 'Title: Product sorting order is wrong\nSummary: Sorting by price shows cheapest items last instead of first.',
  },
  {
    id: 'nondup-mobile-menu-vs-overlap',
    a: 'Title: Mobile menu does not open on iPhone Safari\nSummary: Tapping the hamburger navigation icon on iPhone Safari does nothing.',
    b: 'Title: Mobile menu links overlap on iPhone Safari\nSummary: The menu opens but the navigation links overlap each other on iPhone Safari.',
  },
  {
    id: 'nondup-avatar-reject-vs-stretched',
    a: 'Title: Avatar upload fails for PNG files larger than 2MB\nSummary: Uploading a profile picture as a PNG over 2MB is rejected with an error.',
    b: 'Title: Uploaded avatar appears stretched\nSummary: After a successful profile picture upload the avatar looks stretched and blurry.',
  },
  {
    id: 'nondup-order-status-vs-confirmation-link',
    a: 'Title: Order status update emails are not sent\nSummary: Customers never receive email notifications when their order status changes.',
    b: 'Title: Order confirmation email link returns 404\nSummary: The order confirmation email is delivered but its tracking link opens a not found page.',
  },
];

const newDuplicatePairs = [
  {
    id: 'new-dup-hinglish-otp-email',
    a: 'Title: OTP verification email nahi aa raha\nSummary: Signup ke baad verification OTP email inbox mein deliver nahi hota.',
    b: 'Title: Verification code email not received during signup\nSummary: New users never receive the OTP email needed to verify their email address.',
  },
  {
    id: 'new-dup-hinglish-checkout-crash',
    a: 'Title: Checkout page par app crash ho jata hai\nSummary: Payment button dabate hi checkout screen band ho jati hai aur app crash ho jata hai.',
    b: 'Title: App crashes when tapping Pay at checkout\nSummary: Pressing the payment button on the checkout screen closes the app immediately.',
  },
  {
    id: 'new-dup-csv-export-empty',
    a: 'Title: CSV export downloads an empty file\nSummary: Clicking Export CSV downloads a file with headers but no rows.',
    b: 'Title: Exported CSV contains no data\nSummary: The downloaded CSV report is blank even though the table shows records.',
  },
  {
    id: 'new-dup-search-slow',
    a: 'Title: Product search takes 30 seconds to load\nSummary: Entering a query in the search bar leaves the spinner for around 30 seconds before results appear.',
    b: 'Title: Search results extremely slow\nSummary: Product search requests time out or take half a minute to return results.',
  },
  {
    id: 'new-dup-hinglish-profile-save',
    a: 'Title: Profile save nahi ho raha\nSummary: Profile page par Save button dabane se changes save nahi hote.',
    b: 'Title: Unable to save profile changes\nSummary: Editing name or phone on the profile page and clicking Save does not persist updates.',
  },
  {
    id: 'new-dup-notification-toggle-reset',
    a: 'Title: Email notification toggle resets after refresh\nSummary: Turning off email notifications and reloading the settings page turns the toggle back on.',
    b: 'Title: Notification preferences not saved\nSummary: Email notification setting keeps reverting to enabled after saving or refreshing.',
  },
  {
    id: 'new-dup-video-upload-mp4',
    a: 'Title: MP4 video upload is rejected\nSummary: Trying to upload a valid MP4 file in the media section fails with unsupported format error.',
    b: 'Title: Cannot upload .mp4 videos\nSummary: Uploading an MP4 video shows an error even though MP4 should be supported.',
  },
  {
    id: 'new-dup-hinglish-upi-payment-fail',
    a: 'Title: UPI payment fail ho raha hai checkout par\nSummary: UPI select karke pay karte hain to transaction fail dikhata hai aur order place nahi hota.',
    b: 'Title: UPI checkout payment fails\nSummary: Checkout with UPI shows payment failed and the order is never completed.',
  },
  {
    id: 'new-dup-invoice-pdf-404',
    a: 'Title: Invoice PDF download returns 404\nSummary: Clicking the invoice download link opens a not found page instead of the PDF.',
    b: 'Title: Invoice download link broken\nSummary: Customers cannot download invoice PDFs because the link returns an error page.',
  },
  {
    id: 'new-dup-hinglish-dark-mode-reload',
    a: 'Title: Dark mode reload ke baad reset ho jata hai\nSummary: Dark theme on karke page refresh karne par light mode vapas aa jata hai.',
    b: 'Title: Theme resets to light after page refresh\nSummary: Selecting dark mode does not persist and the app reloads in light theme.',
  },
];

const newNonDuplicatePairs = [
  {
    id: 'new-nondup-hinglish-otp-email-vs-expired',
    a: 'Title: OTP verification email nahi aa raha\nSummary: Signup ke baad verification OTP email inbox mein deliver nahi hota.',
    b: 'Title: OTP email arrives but code expired\nSummary: Verification email is delivered, but the OTP is already expired when entered.',
  },
  {
    id: 'new-nondup-hinglish-checkout-crash-vs-freeze',
    a: 'Title: Checkout page par app crash ho jata hai\nSummary: Payment button dabate hi checkout screen band ho jati hai aur app crash ho jata hai.',
    b: 'Title: Checkout page freezes on payment\nSummary: Payment button dabate hi screen hang ho jati hai aur spinner chalta rehta hai, app band nahi hota.',
  },
  {
    id: 'new-nondup-csv-empty-vs-wrong-columns',
    a: 'Title: CSV export downloads an empty file\nSummary: Clicking Export CSV downloads a file with headers but no rows.',
    b: 'Title: CSV export columns are in wrong order\nSummary: Exported CSV includes all rows but the date and amount columns are swapped.',
  },
  {
    id: 'new-nondup-search-slow-vs-filter-slow',
    a: 'Title: Product search takes 30 seconds to load\nSummary: Entering a query in the search bar leaves the spinner for around 30 seconds before results appear.',
    b: 'Title: Category filter takes 30 seconds to load\nSummary: Selecting a category in the sidebar is slow but typing in search is fast.',
  },
  {
    id: 'new-nondup-hinglish-profile-save-vs-avatar',
    a: 'Title: Profile save nahi ho raha\nSummary: Profile page par Save button dabane se changes save nahi hote.',
    b: 'Title: Profile photo upload nahi ho raha\nSummary: Profile page par new photo select karne par upload fail ho jata hai.',
  },
  {
    id: 'new-nondup-notification-toggle-vs-delayed',
    a: 'Title: Email notification toggle resets after refresh\nSummary: Turning off email notifications and reloading the settings page turns the toggle back on.',
    b: 'Title: Email notifications arrive several hours late\nSummary: Notification preference is saved, but order update emails are delivered hours after the event.',
  },
  {
    id: 'new-nondup-video-upload-format-vs-size',
    a: 'Title: MP4 video upload is rejected\nSummary: Trying to upload a valid MP4 file in the media section fails with unsupported format error.',
    b: 'Title: Large video upload fails due to size limit\nSummary: MP4 format is accepted, but files larger than 100MB fail with a size limit error.',
  },
  {
    id: 'new-nondup-hinglish-upi-payment-fail-vs-refund',
    a: 'Title: UPI payment fail ho raha hai checkout par\nSummary: UPI select karke pay karte hain to transaction fail dikhata hai aur order place nahi hota.',
    b: 'Title: UPI refund pending hai\nSummary: Payment successful tha aur order cancel kiya, lekin refund days tak pending dikh raha hai.',
  },
  {
    id: 'new-nondup-invoice-404-vs-wrong-total',
    a: 'Title: Invoice PDF download returns 404\nSummary: Clicking the invoice download link opens a not found page instead of the PDF.',
    b: 'Title: Invoice total amount is incorrect\nSummary: Downloaded invoice opens fine, but the total includes shipping twice.',
  },
  {
    id: 'new-nondup-dark-mode-reset-vs-contrast',
    a: 'Title: Dark mode reload ke baad reset ho jata hai\nSummary: Dark theme on karke page refresh karne par light mode vapas aa jata hai.',
    b: 'Title: Dark mode text is hard to read\nSummary: Dark theme stays enabled after refresh, but secondary text has very low contrast.',
  },
];

const duplicatePairs = [...oldDuplicatePairs, ...newDuplicatePairs];
const nonDuplicatePairs = [...oldNonDuplicatePairs, ...newNonDuplicatePairs];

const cache = new Map();
async function embedCached(text) {
  if (!cache.has(text)) {
    cache.set(text, await embedText(text));
  }
  return cache.get(text);
}

function titleAndSummary(text) {
  const title = text.match(/^Title:\s*(.*)$/m)?.[1]?.trim() || '';
  const summary = text.match(/^Summary:\s*(.*)$/m)?.[1]?.trim() || '';
  return { title, summary };
}

function reportFromPairText(text) {
  const { title, summary } = titleAndSummary(text);
  return {
    extracted: {
      title,
      summary,
      steps: [],
      expected: '',
      actual: '',
      browser: '',
    },
    aiPrediction: { type: 'bug', severity: 'medium', component: 'other', confidence: 0.9 },
  };
}

function candidateFromPairText(text) {
  const { title } = titleAndSummary(text);
  return {
    issueNumber: 1,
    title,
    textSnapshot: text,
    state: 'open',
  };
}

async function evaluatePair(pair, expected) {
  const [a, b] = await Promise.all([embedCached(pair.a), embedCached(pair.b)]);
  const similarity = cosineSimilarity(a, b);

  if (similarity >= env.duplicateAutoLinkThreshold) {
    return {
      ...pair,
      expected,
      similarity,
      stage: 'auto_similarity',
      verdict: null,
      reason: '',
      predictedDuplicate: true,
      prediction: 'duplicate',
    };
  }

  if (similarity >= env.duplicateReviewThreshold) {
    let comparison;
    try {
      comparison = await compareDuplicateCandidate(
        reportFromPairText(pair.a),
        candidateFromPairText(pair.b)
      );
    } catch (err) {
      return {
        ...pair,
        expected,
        similarity,
        stage: 'gemini_compare_error',
        verdict: null,
        reason: err?.code || 'DUPLICATE_COMPARE_FAILED',
        predictedDuplicate: false,
        prediction: 'review',
      };
    }

    const verdict = comparison.verdict;
    return {
      ...pair,
      expected,
      similarity,
      stage: 'gemini_compare',
      verdict,
      reason: comparison.reason,
      predictedDuplicate: verdict === 'same',
      prediction:
        verdict === 'same'
          ? 'duplicate'
          : verdict === 'different'
            ? 'unique'
            : 'review',
    };
  }

  return {
    ...pair,
    expected,
    similarity,
    stage: 'below_review',
    verdict: null,
    reason: '',
    predictedDuplicate: false,
    prediction: 'unique',
  };
}

function formatResult(result) {
  const similarity = result.similarity.toFixed(4);
  if (result.stage === 'auto_similarity') {
    return `${similarity} AUTO_LINK (>= ${env.duplicateAutoLinkThreshold})`;
  }
  if (result.stage === 'below_review') {
    return `${similarity} UNIQUE (< ${env.duplicateReviewThreshold})`;
  }
  if (result.stage === 'gemini_compare_error') {
    return `${similarity} GEMINI_ERROR -> REVIEW (${result.reason})`;
  }
  return `${similarity} GEMINI_${result.verdict.toUpperCase()}${
    result.verdict === 'same'
      ? ' -> LINK'
      : result.verdict === 'different'
        ? ' -> UNIQUE'
        : ' -> REVIEW'
  } (${result.reason})`;
}

function summarizeGroup(label, results) {
  const linked = results.filter((r) => r.predictedDuplicate);
  const falseMatches =
    label === 'NON-DUPLICATE'
      ? results.filter((r) => r.predictedDuplicate)
      : [];
  const missedDuplicates =
    label === 'DUPLICATE' ? results.filter((r) => !r.predictedDuplicate) : [];
  const reviewOnly = results.filter((r) => r.prediction === 'review');
  return { linked, falseMatches, missedDuplicates, reviewOnly };
}

async function main() {
  console.log(
    `Embedding model: ${env.geminiEmbeddingModel} | dimensions: ${env.geminiEmbeddingDimensions}`
  );
  console.log(`Chat model: ${env.geminiChatModel}`);
  console.log(
    `Thresholds: review=${env.duplicateReviewThreshold} | auto-link=${env.duplicateAutoLinkThreshold}`
  );
  console.log(
    `Pairs: ${duplicatePairs.length} duplicate (${oldDuplicatePairs.length} old + ${newDuplicatePairs.length} new), ${nonDuplicatePairs.length} non-duplicate (${oldNonDuplicatePairs.length} old + ${newNonDuplicatePairs.length} new)\n`
  );

  const results = { duplicate: [], nonDuplicate: [] };

  for (const pair of duplicatePairs) {
    const result = await evaluatePair(pair, 'duplicate');
    results.duplicate.push(result);
    const status = result.predictedDuplicate
      ? 'LINKED'
      : result.prediction === 'review'
        ? 'REVIEW_MISSED'
        : 'MISSED';
    console.log(
      `[DUPLICATE]     ${pair.id}: ${formatResult(result)} => ${status}`
    );
  }

  for (const pair of nonDuplicatePairs) {
    const result = await evaluatePair(pair, 'non-duplicate');
    results.nonDuplicate.push(result);
    const status = result.predictedDuplicate
      ? 'FALSE_MATCH'
      : result.prediction === 'review'
        ? 'REVIEW_SAFE'
        : 'UNIQUE';
    console.log(
      `[NON-DUPLICATE] ${pair.id}: ${formatResult(result)} => ${status}`
    );
  }

  const duplicateSummary = summarizeGroup('DUPLICATE', results.duplicate);
  const nonDuplicateSummary = summarizeGroup('NON-DUPLICATE', results.nonDuplicate);

  const autoLinked = results.duplicate.filter(
    (r) => r.predictedDuplicate && r.stage === 'auto_similarity'
  );
  const geminiLinked = results.duplicate.filter(
    (r) => r.predictedDuplicate && r.stage === 'gemini_compare'
  );
  const duplicateReview = results.duplicate.filter(
    (r) => r.prediction === 'review'
  );
  const duplicateDifferent = results.duplicate.filter(
    (r) => r.stage === 'gemini_compare' && r.verdict === 'different'
  );
  const nonDuplicateReview = results.nonDuplicate.filter(
    (r) => r.prediction === 'review'
  );

  const minDuplicate = Math.min(...results.duplicate.map((r) => r.similarity));
  const maxNonDuplicate = Math.max(
    ...results.nonDuplicate.map((r) => r.similarity)
  );

  console.log('\nSummary:');
  console.log(
    `Duplicate pairs linked automatically (>= ${env.duplicateAutoLinkThreshold}): ${autoLinked.length}/${results.duplicate.length}`
  );
  console.log(
    `Duplicate pairs linked after Gemini compare: ${geminiLinked.length}/${results.duplicate.length}`
  );
  console.log(
    `Duplicate pairs sent to admin review: ${duplicateReview.length}/${results.duplicate.length}`
  );
  console.log(
    `Duplicate pairs missed as different: ${duplicateDifferent.length}/${results.duplicate.length}`
  );
  console.log(
    `Non-duplicate pairs kept unique: ${
      results.nonDuplicate.filter((r) => r.prediction === 'unique').length
    }/${results.nonDuplicate.length}`
  );
  console.log(
    `Non-duplicate pairs sent to admin review: ${nonDuplicateReview.length}/${results.nonDuplicate.length}`
  );
  console.log(
    `Non-duplicate pairs falsely linked: ${nonDuplicateSummary.falseMatches.length}/${results.nonDuplicate.length}`
  );
  console.log(
    `False duplicates (false matches): ${nonDuplicateSummary.falseMatches.length}`
  );
  for (const r of nonDuplicateSummary.falseMatches) {
    console.log(`  - ${r.id}: ${formatResult(r)}`);
  }
  console.log(
    `Missed duplicates (not linked): ${duplicateSummary.missedDuplicates.length}`
  );
  for (const r of duplicateSummary.missedDuplicates) {
    console.log(`  - ${r.id}: ${formatResult(r)}`);
  }
  console.log(`Min duplicate similarity: ${minDuplicate.toFixed(4)}`);
  console.log(`Max non-duplicate similarity: ${maxNonDuplicate.toFixed(4)}`);

  const pass =
    nonDuplicateSummary.falseMatches.length === 0 &&
    duplicateSummary.missedDuplicates.length === 0;
  console.log(`End-to-end classification: ${pass ? 'PASS' : 'FAIL'}`);

  if (!pass) {
    console.log(
      'Classification failed. .env was NOT modified; review the false/missed entries above before changing thresholds or prompts.'
    );
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Similarity test failed:', err?.code || err?.message || err);
  process.exitCode = 1;
});
