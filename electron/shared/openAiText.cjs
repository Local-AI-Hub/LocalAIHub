// https://developers.openai.com/api/docs/deprecations
const rule={
  "date": "2027-01-14",
  "replacement": "gpt-6-luna",
  "ids": [
    "gpt-4o",
    "gpt-4o-2024-08-06",
    "gpt-4o-2024-11-20",
    "gpt-4o-mini",
    "gpt-4o-mini-2024-07-18",
    "gpt-4.1",
    "gpt-4.1-2025-04-14",
    "gpt-4.1-mini",
    "gpt-4.1-mini-2025-04-14"
  ]
};
function retirement(id){
  if(!rule.ids.includes(id))return;
  const retired=Date.now()>=Date.parse(rule.date+'T00:00:00Z');
  return {date:rule.date,replacement:rule.replacement,retired,notice:id+(retired?' retired on ':' retires on ')+rule.date+'. Select '+rule.replacement+' explicitly before running a saved pipeline.'};
}
module.exports={retirement,replacement:rule.replacement};
