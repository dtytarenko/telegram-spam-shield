import * as nsfwjs from 'nsfwjs';
import * as tf from '@tensorflow/tfjs-node';
import axios from 'axios';
import sharp from 'sharp';
import { logger } from '../utils/logger';
import { NSFWDetectionResult, NSFWCategory } from '../types';
import config from '../utils/config';

class NSFWDetectionService {
  private model: nsfwjs.NSFWJS | null = null;
  private modelLoading: Promise<void> | null = null;

  constructor() {
    // Start loading model immediately
    this.initialize();
  }

  private async initialize(): Promise<void> {
    if (this.modelLoading) {
      return this.modelLoading;
    }

    this.modelLoading = this.loadModel();
    return this.modelLoading;
  }

  private async loadModel(): Promise<void> {
    try {
      logger.info('Loading NSFW detection model...');

      // Load the model (using MobileNetV2 Mid for best accuracy/performance balance)
      const modelName = (process.env.NSFW_MODEL || 'mobilenet_v2_mid') as nsfwjs.ModelType;
      this.model = await nsfwjs.load(modelName);

      logger.info('NSFW detection model loaded successfully', { modelName });
    } catch (error) {
      logger.error('Failed to load NSFW detection model', error);
      throw error;
    }
  }

  /**
   * Download image from Telegram
   */
  private async downloadImage(url: string): Promise<Buffer> {
    try {
      const response = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 10000,
        headers: {
          'User-Agent': 'TelegramBot/1.0'
        }
      });

      return Buffer.from(response.data);
    } catch (error) {
      logger.error('Failed to download image', { url, error });
      throw new Error('Failed to download image');
    }
  }

  /**
   * Preprocess image for NSFW detection
   */
  private async preprocessImage(imageBuffer: Buffer): Promise<tf.Tensor3D> {
    try {
      // Resize image to 224x224 (model input size)
      const processedBuffer = await sharp(imageBuffer)
        .resize(224, 224, {
          fit: 'cover',
          position: 'center'
        })
        .toFormat('jpeg')
        .toBuffer();

      // Convert to tensor
      const tensor = tf.node.decodeImage(processedBuffer, 3) as tf.Tensor3D;

      // Normalize pixel values to [0, 1]
      const normalized = tensor.toFloat().div(tf.scalar(255));

      // Clean up
      tensor.dispose();

      return normalized as tf.Tensor3D;
    } catch (error) {
      logger.error('Failed to preprocess image', error);
      throw new Error('Failed to preprocess image');
    }
  }

  /**
   * Classify image and return NSFW detection result
   */
  public async detectNSFW(imageUrl: string): Promise<NSFWDetectionResult> {
    // Ensure model is loaded
    if (!this.model) {
      await this.initialize();
    }

    if (!this.model) {
      throw new Error('NSFW model not initialized');
    }

    let imageTensor: tf.Tensor3D | null = null;

    try {
      // Download image
      logger.debug('Downloading image for NSFW detection', { imageUrl });
      const imageBuffer = await this.downloadImage(imageUrl);

      // Preprocess image
      imageTensor = await this.preprocessImage(imageBuffer);

      // Classify
      const predictions = await this.model.classify(imageTensor);

      // Sort by probability (highest first)
      predictions.sort((a, b) => b.probability - a.probability);

      // Map to our type
      const categories: NSFWCategory[] = predictions.map(p => ({
        className: p.className,
        probability: p.probability
      }));

      // Determine if NSFW based on thresholds
      const nsfwClasses = ['Porn', 'Hentai', 'Sexy'];
      const maxNSFWScore = Math.max(
        ...predictions
          .filter(p => nsfwClasses.includes(p.className))
          .map(p => p.probability)
      );

      const isNSFW = maxNSFWScore >= config.nsfwThreshold;

      logger.debug('NSFW detection complete', {
        isNSFW,
        score: maxNSFWScore,
        topPrediction: predictions[0]
      });

      return {
        isNSFW,
        score: maxNSFWScore,
        categories
      };
    } catch (error) {
      logger.error('NSFW detection failed', { imageUrl, error });

      // Return safe default on error (don't ban users due to technical issues)
      return {
        isNSFW: false,
        score: 0,
        categories: []
      };
    } finally {
      // Clean up tensor
      if (imageTensor) {
        imageTensor.dispose();
      }
    }
  }

  /**
   * Detect NSFW from buffer directly
   */
  public async detectNSFWFromBuffer(imageBuffer: Buffer): Promise<NSFWDetectionResult> {
    if (!this.model) {
      await this.initialize();
    }

    if (!this.model) {
      throw new Error('NSFW model not initialized');
    }

    let imageTensor: tf.Tensor3D | null = null;

    try {
      imageTensor = await this.preprocessImage(imageBuffer);
      const predictions = await this.model.classify(imageTensor);

      predictions.sort((a, b) => b.probability - a.probability);

      const categories: NSFWCategory[] = predictions.map(p => ({
        className: p.className,
        probability: p.probability
      }));

      const nsfwClasses = ['Porn', 'Hentai', 'Sexy'];
      const maxNSFWScore = Math.max(
        ...predictions
          .filter(p => nsfwClasses.includes(p.className))
          .map(p => p.probability),
        0
      );

      const isNSFW = maxNSFWScore >= config.nsfwThreshold;

      return {
        isNSFW,
        score: maxNSFWScore,
        categories
      };
    } catch (error) {
      logger.error('NSFW detection from buffer failed', error);
      return {
        isNSFW: false,
        score: 0,
        categories: []
      };
    } finally {
      if (imageTensor) {
        imageTensor.dispose();
      }
    }
  }

  /**
   * Batch detection for multiple images
   */
  public async detectBatch(imageUrls: string[]): Promise<NSFWDetectionResult[]> {
    const results = await Promise.allSettled(
      imageUrls.map(url => this.detectNSFW(url))
    );

    return results.map(result => {
      if (result.status === 'fulfilled') {
        return result.value;
      } else {
        logger.error('Batch NSFW detection failed for an image', result.reason);
        return {
          isNSFW: false,
          score: 0,
          categories: []
        };
      }
    });
  }

  /**
   * Clean up resources
   */
  public dispose(): void {
    if (this.model) {
      logger.info('Disposing NSFW model');
      // TensorFlow cleanup happens automatically
      this.model = null;
    }
  }
}

// Singleton instance
export const nsfwDetection = new NSFWDetectionService();
