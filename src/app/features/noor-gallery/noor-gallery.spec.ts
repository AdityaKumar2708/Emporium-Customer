import { ComponentFixture, TestBed } from '@angular/core/testing';

import { NoorGallery } from './noor-gallery';

describe('NoorGallery', () => {
  let component: NoorGallery;
  let fixture: ComponentFixture<NoorGallery>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NoorGallery],
    }).compileComponents();

    fixture = TestBed.createComponent(NoorGallery);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
