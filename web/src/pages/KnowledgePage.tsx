import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  INPUT_CLASS,
  LoadingBlock,
  SELECT_CLASS,
  Tabs,
} from '../components/ui';
import { fetchKnowledgeDocs, isHttpStatus, searchKnowledge, toErrorMessage } from '../lib/api';
import { docTypeLabel } from '../lib/format';
import { buildHash, replaceRoute, useHashRoute } from '../lib/router';
import type {
  DocumentType,
  KnowledgeDocsResponse,
  KnowledgeSearchResponse,
} from '../lib/types';

type DocTypeFilter = 'all' | DocumentType;

function chunkElementId(docId: string, chunkId: string): string {
  return `kb-chunk-${encodeURIComponent(docId)}-${encodeURIComponent(chunkId)}`;
}

export function KnowledgePage() {
  const route = useHashRoute();
  const urlDoc = route.query.get('doc');
  const urlChunk = route.query.get('chunk');

  const [docsData, setDocsData] = useState<KnowledgeDocsResponse | null>(null);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(5);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchForbidden, setSearchForbidden] = useState(false);
  const [searchResult, setSearchResult] = useState<KnowledgeSearchResponse | null>(null);
  const [searchValidationError, setSearchValidationError] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<DocTypeFilter>('all');
  const [docSearch, setDocSearch] = useState('');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(() => urlDoc);
  const [highlightedChunkId, setHighlightedChunkId] = useState<string | null>(() => urlChunk);

  const searchReqRef = useRef(0);
  const lastExternalHashRef = useRef(route.raw);
  const lastOwnWriteRef = useRef<string | null>(null);

  const loadDocs = useCallback(async () => {
    setDocsLoading(true);
    setDocsError(null);
    try {
      const data = await fetchKnowledgeDocs();
      setDocsData(data);
    } catch (error) {
      setDocsError(toErrorMessage(error));
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDocs();
    return () => {
      searchReqRef.current += 1;
    };
  }, [loadDocs]);

  // 外部深链跳转（如证据面板点击 docId#chunkId）
  useEffect(() => {
    if (route.raw === lastOwnWriteRef.current || route.raw === lastExternalHashRef.current) {
      return;
    }
    lastExternalHashRef.current = route.raw;
    if (urlDoc) {
      setSelectedDocId(urlDoc);
      setHighlightedChunkId(urlChunk ?? null);
      setTypeFilter('all');
      setDocSearch('');
    }
  }, [route.raw, urlDoc, urlChunk]);

  // 文档加载完成后：若无选中项或 URL 无 doc 参数，默认选中第一份文档
  useEffect(() => {
    if (!docsData || docsData.documents.length === 0) {
      return;
    }
    if (!selectedDocId && !urlDoc) {
      setSelectedDocId(docsData.documents[0]!.docId);
    }
  }, [docsData, selectedDocId, urlDoc]);

  // 选中并高亮分块后滚动到可视区域中央
  useEffect(() => {
    if (!selectedDocId || !highlightedChunkId || docsLoading) {
      return;
    }
    const element = document.getElementById(chunkElementId(selectedDocId, highlightedChunkId));
    if (element) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      element.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    }
  }, [selectedDocId, highlightedChunkId, docsLoading]);

  const filteredDocs = useMemo(() => {
    const documents = docsData?.documents ?? [];
    const keyword = docSearch.trim().toLowerCase();
    return documents.filter((doc) => {
      if (typeFilter !== 'all' && doc.docType !== typeFilter) {
        return false;
      }
      if (keyword && !`${doc.docId} ${doc.title}`.toLowerCase().includes(keyword)) {
        return false;
      }
      return true;
    });
  }, [docsData, typeFilter, docSearch]);

  const selectedDoc = useMemo(
    () => docsData?.documents.find((doc) => doc.docId === selectedDocId) ?? null,
    [docsData, selectedDocId],
  );

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (searching) {
      return;
    }
    setSearchValidationError(null);
    setSearchError(null);
    setSearchForbidden(false);
    const trimmed = query.trim();
    if (trimmed.length < 1 || trimmed.length > 500) {
      setSearchValidationError('检索内容 trim 后长度须为 1–500 个字符，请调整后重试。');
      return;
    }
    searchReqRef.current += 1;
    const token = searchReqRef.current;
    setSearching(true);
    try {
      const result = await searchKnowledge({ query: trimmed, topK });
      if (searchReqRef.current !== token) {
        return;
      }
      setSearchResult(result);
    } catch (error) {
      if (searchReqRef.current !== token) {
        return;
      }
      setSearchResult(null);
      setSearchError(toErrorMessage(error));
      setSearchForbidden(isHttpStatus(error, 403));
    } finally {
      if (searchReqRef.current === token) {
        setSearching(false);
      }
    }
  };

  const jumpToChunk = (docId: string, chunkId: string | null) => {
    setSelectedDocId(docId);
    setHighlightedChunkId(chunkId);
    setTypeFilter('all');
    setDocSearch('');
    const target = buildHash('/knowledge', {
      doc: docId,
      ...(chunkId ? { chunk: chunkId } : {}),
    });
    lastOwnWriteRef.current = target;
    replaceRoute(target);
  };

  const maxScore = useMemo(() => {
    if (!searchResult || searchResult.results.length === 0) {
      return 0;
    }
    return Math.max(...searchResult.results.map((item) => item.score), 0);
  }, [searchResult]);

  const typeCounts = useMemo(() => {
    const counts: Record<DocumentType, number> = { runbook: 0, policy: 0, history_ticket: 0 };
    for (const doc of docsData?.documents ?? []) {
      if (doc.docType in counts) {
        counts[doc.docType] += 1;
      }
    }
    return counts;
  }, [docsData]);

  return (
    <div className="space-y-6">
      {/* 检索配置头部 */}
      <Card
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <Icon name="knowledge" size={20} className="text-blue-600" />
            <span>知识库检索与文档浏览</span>
          </span>
        }
        subtitle="全局只读知识库（不按租户隔离）：包含运行手册、安全政策与历史工单文档"
        actions={
          <Button size="sm" icon="refresh" onClick={() => void loadDocs()} loading={docsLoading}>
            刷新文档
          </Button>
        }
      >
        {docsError && !docsData ? (
          <Alert tone="error" title="加载知识库文档失败（GET /knowledge/docs）" action={<Button size="sm" onClick={() => void loadDocs()}>重试</Button>}>
            {docsError}
          </Alert>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-gray-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">当前检索策略</p>
              <div className="mt-1.5 flex items-center gap-2">
                {docsData ? (
                  docsData.strategy === 'hybrid' ? (
                    <Badge tone="info" dot>hybrid · 混合检索</Badge>
                  ) : (
                    <Badge tone="neutral" dot>bm25 · 关键词检索</Badge>
                  )
                ) : (
                  <span className="text-xs text-slate-400">加载中…</span>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-gray-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Embedding 模型</p>
              <p className="mt-1.5 break-all font-mono text-xs font-semibold text-gray-900">
                {docsData
                  ? docsData.embeddingModel ?? '未启用（仅 BM25 词面检索）'
                  : '加载中…'}
              </p>
            </div>
            <div className="rounded-lg border border-gray-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">文档总数</p>
              <p className="mt-1 text-xl font-semibold text-gray-900">{docsData ? docsData.documentCount : '—'}</p>
            </div>
            <div className="rounded-lg border border-gray-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">分块总数（chunks）</p>
              <p className="mt-1 text-xl font-semibold text-gray-900">{docsData ? docsData.chunkCount : '—'}</p>
            </div>
          </div>
        )}
      </Card>

      {/* 检索试玩 */}
      <Card
        title="检索试玩（Playground）"
        subtitle="调用与 Agent 相同配置的检索器（POST /knowledge/search），用于验证查询召回与引用定位"
      >
        <form className="space-y-3" onSubmit={(event) => void handleSearch(event)} noValidate>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <label htmlFor="kb-query" className="text-sm font-medium text-gray-700">检索查询词</label>
                <span className={`text-xs font-mono ${query.trim().length > 500 ? 'text-rose-600' : 'text-slate-400'}`}>
                  {query.length} / 500
                </span>
              </div>
              <input
                id="kb-query"
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={600}
                placeholder="例如：账号被锁定后如何安全解锁？或 VPN 证书错误…"
                aria-invalid={Boolean(searchValidationError)}
                className={`${INPUT_CLASS} mt-1.5`}
              />
            </div>
            <div className="w-full lg:w-36">
              <label htmlFor="kb-topk" className="block text-sm font-medium text-gray-700">topK（返回条数）</label>
              <select
                id="kb-topk"
                value={topK}
                onChange={(event) => setTopK(Number(event.target.value))}
                className={`${SELECT_CLASS} mt-1.5`}
              >
                {[3, 5, 8, 10].map((value) => (
                  <option key={value} value={value}>top {value}</option>
                ))}
              </select>
            </div>
            <div className="shrink-0">
              <Button type="submit" variant="primary" icon="search" loading={searching} disabled={query.trim().length === 0}>
                {searching ? '检索中…' : '执行检索'}
              </Button>
            </div>
          </div>
          {searchValidationError ? (
            <Alert tone="warning">{searchValidationError}</Alert>
          ) : null}
          {searching ? (
            <p role="status" className="flex items-center gap-2 text-xs text-blue-700">
              <Icon name="clock" size={14} />
              正在检索中，查询词输入保持可见。若当前为 Hybrid 检索，首次加载本地 GGUF 向量模型可能需要数十秒，请耐心等待…
            </p>
          ) : null}
        </form>

        {searchError ? (
          <div className="mt-4">
            <Alert tone="error" title="检索请求失败">
              <p>{searchError}</p>
              {searchForbidden ? (
                <p className="mt-1.5 text-xs text-slate-600">
                  提示：服务端对 viewer 角色限制非 GET/HEAD 请求，因此 POST /knowledge/search 可能返回 403。您仍可在下方「文档浏览」中查看全部文档与分块原文。
                </p>
              ) : null}
            </Alert>
          </div>
        ) : null}

        {searchResult ? (
          <div className="mt-5 border-t border-gray-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm text-gray-900">
                查询：<span className="font-semibold">“{searchResult.query}”</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="info" className="font-mono">{searchResult.strategy}</Badge>
                <span className="text-slate-500">命中 {searchResult.results.length} 条结果（按分数降序）</span>
              </div>
            </div>

            {searchResult.results.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  compact
                  icon="search"
                  title="没有检索到相关文档片段"
                  description="当前阈值过滤后无匹配结果。可尝试更换关键词（如使用工单中出现的工号、设备号、软件名或错误码）后重试。"
                />
              </div>
            ) : (
              <ol className="mt-4 space-y-3">
                {searchResult.results.map((item, index) => {
                  const percent = maxScore > 0 ? Math.min(100, Math.max(4, (item.score / maxScore) * 100)) : 4;
                  const ref = `${item.docId}#${item.chunkId}`;
                  return (
                    <li key={`${ref}-${index}`} className="rounded-xl border border-gray-200 bg-white p-4 transition-all duration-200 hover:border-blue-200 hover:shadow-sm">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={index < 3 ? 'info' : 'neutral'}>#{index + 1}</Badge>
                            <h3 className="text-sm font-semibold text-gray-900">{item.title}</h3>
                            <Badge tone="neutral">{docTypeLabel(item.docType)}</Badge>
                          </div>
                          <p className="mt-1.5 font-mono text-xs font-medium text-blue-700">{ref}</p>
                        </div>
                        <div className="w-40 shrink-0 text-right">
                          <p className="font-mono text-xs font-semibold text-gray-900">score {item.score.toFixed(4)}</p>
                          <div
                            className="mt-1.5 h-2 w-full rounded-lg bg-slate-100"
                            role="progressbar"
                            aria-label={`第 ${index + 1} 名相对分数`}
                            aria-valuenow={Number(percent.toFixed(1))}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            title={`相对本次最高分数的比例：${percent.toFixed(1)}%`}
                          >
                            <div className="h-2 rounded-lg bg-blue-600" style={{ width: `${percent}%` }} />
                          </div>
                        </div>
                      </div>
                      <p className="mt-2.5 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                        {item.snippet}
                      </p>
                      <div className="mt-3 flex justify-end">
                        <Button size="sm" variant="ghost" icon="link" onClick={() => jumpToChunk(item.docId, item.chunkId)}>
                          查看原文分块并高亮
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        ) : null}
      </Card>

      {/* 文档浏览 */}
      <Card
        title={`文档浏览（${docsData?.documents.length ?? 0}）`}
        subtitle="左侧选择文档，右侧查看全部原始分块文本（纯只读）"
        padding="none"
      >
        {docsLoading && !docsData ? (
          <div className="p-5">
            <LoadingBlock label="正在加载知识库文档列表…" rows={5} />
          </div>
        ) : !docsData || docsData.documents.length === 0 ? (
          <div className="p-5">
            <EmptyState compact icon="knowledge" title="知识库暂无文档" description="文档列表为空，请确认后端知识库资源已加载。" />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
            {/* 文档列表 */}
            <div className="border-b border-gray-200 p-4 lg:border-b-0 lg:border-r">
              <Tabs<DocTypeFilter>
                variant="pill"
                ariaLabel="文档类型筛选"
                value={typeFilter}
                onChange={(key) => setTypeFilter(key)}
                items={[
                  { key: 'all', label: '全部', count: docsData.documents.length },
                  { key: 'runbook', label: '手册', count: typeCounts.runbook },
                  { key: 'policy', label: '政策', count: typeCounts.policy },
                  { key: 'history_ticket', label: '历史', count: typeCounts.history_ticket },
                ]}
                className="mb-3"
              />
              <label htmlFor="kb-doc-search" className="sr-only">搜索文档标题或 docId</label>
              <input
                id="kb-doc-search"
                type="search"
                value={docSearch}
                onChange={(event) => setDocSearch(event.target.value)}
                placeholder="搜索标题或 docId…"
                className={`${INPUT_CLASS} mb-3 py-1.5 text-xs`}
              />
              <p className="mb-2 text-[11px] text-slate-400">显示 {filteredDocs.length} / {docsData.documents.length} 份文档</p>

              {filteredDocs.length === 0 ? (
                <p className="rounded-lg bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">没有匹配的文档</p>
              ) : (
                <ul className="max-h-[560px] space-y-1.5 overflow-y-auto pr-1" aria-label="文档列表">
                  {filteredDocs.map((doc) => {
                    const selected = doc.docId === selectedDocId;
                    return (
                      <li key={doc.docId}>
                        <button
                          type="button"
                          onClick={() => jumpToChunk(doc.docId, null)}
                          aria-current={selected ? 'true' : undefined}
                          className={`w-full rounded-lg border px-3 py-2.5 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] ${
                            selected
                              ? 'border-blue-500 bg-blue-50/60'
                              : 'border-gray-200 bg-white hover:bg-gray-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-blue-700">{doc.docId}</span>
                            <span className="font-mono text-[11px] text-slate-400">v{doc.version} · {doc.chunks.length} 块</span>
                          </div>
                          <p className="mt-1 text-xs font-medium leading-snug text-gray-900">{doc.title}</p>
                          <p className="mt-1 text-[11px] text-slate-500">{docTypeLabel(doc.docType)}</p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* 文档详情与分块 */}
            <div className="min-w-0 p-4 sm:p-5">
              {selectedDoc ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 pb-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="info">{docTypeLabel(selectedDoc.docType)}</Badge>
                        <Badge tone="neutral" className="font-mono">version {selectedDoc.version}</Badge>
                        <Badge tone="neutral">{selectedDoc.chunks.length} 个分块</Badge>
                      </div>
                      <h3 className="mt-2 text-lg font-semibold tracking-tight text-gray-900">{selectedDoc.title}</h3>
                      <div className="mt-1 flex items-center gap-1 font-mono text-xs text-slate-500">
                        docId: {selectedDoc.docId}
                        <CopyButton text={selectedDoc.docId} label="复制 docId" />
                      </div>
                    </div>
                  </div>

                  <ol className="space-y-3" aria-label="文档分块内容">
                    {selectedDoc.chunks.map((chunk, index) => {
                      const isHighlighted = highlightedChunkId === chunk.chunkId;
                      return (
                        <li key={chunk.chunkId}>
                          <article
                            id={chunkElementId(selectedDoc.docId, chunk.chunkId)}
                            className={`scroll-mt-24 rounded-xl border p-4 transition-all duration-200 ${
                              isHighlighted
                                ? 'border-blue-500 bg-blue-50/50 shadow-sm ring-2 ring-blue-100'
                                : 'border-gray-200 bg-white'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-gray-800">chunkId: {chunk.chunkId}</span>
                                <span className="text-[11px] text-slate-400">#{index + 1}</span>
                              </div>
                              {isHighlighted ? <Badge tone="info" dot>当前定位分块</Badge> : null}
                            </div>
                            <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
                              {chunk.text}
                            </p>
                          </article>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ) : selectedDocId ? (
                <Alert
                  tone="warning"
                  title={`未找到 docId 为「${selectedDocId}」的文档`}
                  action={
                    docsData.documents[0] ? (
                      <Button size="sm" onClick={() => jumpToChunk(docsData.documents[0]!.docId, null)}>
                        打开第一份文档
                      </Button>
                    ) : undefined
                  }
                >
                  该文档可能不存在或链接中的 docId 有误。您仍可从左侧列表选择任意文档浏览。
                </Alert>
              ) : (
                <EmptyState compact icon="doc" title="请选择左侧文档" description="点击任意文档查看其全部分块原文。" />
              )}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
