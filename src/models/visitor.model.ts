import mongoose from 'mongoose';

const visitorSchema = new mongoose.Schema(
  {
    ip: {
      type: String,
      required: true,
      trim: true,
    },
    country: {
      type: String,
      default: 'Unknown',
      trim: true,
    },
    device: {
      type: String,
      default: 'unknown',
      trim: true,
    },
    source: {
  type: String,
  default: 'Direct',
  trim: true,
},
    referrer: {
      type: String,
      default: 'Unknown',
      trim: true,
    },
    startTime: {
      type: Date,
      default: Date.now,
      required: true,
    },
    endTime: Date,
    // Duration in seconds
    duration: Number,
  },
  {
    timestamps: true,
  }
);

visitorSchema.index({ startTime: 1 });

export const VisitorModel = mongoose.model('Visitor', visitorSchema);

