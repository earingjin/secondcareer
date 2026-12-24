const query = new URLSearchParams(location.search), entry = query.get('entry');
if (entry === 'pre') import('./live/public-survey.js');
// A post link carries linkId and needs no login (STEP 4). `entry=post` without linkId is the existing
// notice link of the logged-in path and still goes to the normal app.
else if (entry === 'post' && query.has('linkId')) import('./live/public-post-survey.js');
else import('./live/app.js');
