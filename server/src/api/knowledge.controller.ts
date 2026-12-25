import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  KNOWLEDGE_SERVICE,
  type KnowledgeService,
} from '../insights';
import { RateLimitGuard } from '../security';
import { AuthGuard } from './auth.guard';
import {
  KnowledgeSearchBodySchema,
  parseBodyWithSchema,
} from './dto';

@Controller('knowledge')
@UseGuards(RateLimitGuard, AuthGuard)
export class KnowledgeController {
  constructor(
    @Optional()
    @Inject(KNOWLEDGE_SERVICE)
    private readonly knowledge?: KnowledgeService,
  ) {}

  private requireKnowledge(): KnowledgeService {
    if (!this.knowledge) {
      throw new ServiceUnavailableException(
        'Knowledge service is not configured',
      );
    }
    return this.knowledge;
  }

  @Get('docs')
  listDocuments() {
    return this.requireKnowledge().listDocuments();
  }

  @Post('search')
  @HttpCode(HttpStatus.OK)
  async search(@Body() body: unknown) {
    const input = parseBodyWithSchema(KnowledgeSearchBodySchema, body);
    return this.requireKnowledge().search(input.query, input.topK ?? 5);
  }
}
