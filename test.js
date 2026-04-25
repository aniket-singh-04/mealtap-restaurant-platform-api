const mongoose = require('mongoose');
const { SubscriptionPlanModel } = require('./dist/model/subscriptionPlan.model.js');
const { SubscriptionBillingCycle } = require('./dist/types/subscriptionTypes.js');

mongoose.connect('mongodb://127.0.0.1:27017/restaurant-ordering').then(async () => {
    try {
        const trialSnapshot = {
          code: 'trial-7-day',
          planGroup: 'trial',
          name: 'Free Trial',
          billingCycle: SubscriptionBillingCycle?.MONTHLY || 'MONTHLY',
          amountMinor: 0,
          currency: 'INR',
          description: 'Trial access to finish setup and launch your restaurant.',
        };
        const trialPlan = await SubscriptionPlanModel.findOneAndUpdate(
            { code: trialSnapshot.code },
            {
              $setOnInsert: {
                ...trialSnapshot,
                features: [],
                sortOrder: 0,
                isActive: false,
              },
            },
            { upsert: true, new: true },
        );
        console.log('SUCCESS:', trialPlan);
    } catch (err) {
        console.error('ERROR:', err);
    } finally {
        mongoose.disconnect();
    }
});
