from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page()
    pg.goto('file:///home/claude/guide/guide.html'); pg.wait_for_timeout(500)
    pg.pdf(path='/home/claude/guide/GoMichi-written-instructions.pdf', format='Letter', print_background=True,
           display_header_footer=True, header_template='<span></span>',
           footer_template='<div style="font-size:8pt;color:#7a8a9b;width:100%;text-align:center;font-family:Arial">GoMichi written instructions · gomichi.app · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
           margin={'top':'0.6in','bottom':'0.7in','left':'0.75in','right':'0.75in'})
    b.close()
